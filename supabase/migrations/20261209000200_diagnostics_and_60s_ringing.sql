-- 1. Diagnostics: crash reports sent by the app and failed call alerts.
--    Only the service role (edge functions, admin portal) can read or write.
create table if not exists public.app_diagnostic_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('crash', 'push_failure')),
  phone text,
  platform text,
  app_version text,
  build text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists app_diagnostic_events_created_idx on public.app_diagnostic_events (created_at desc);
alter table public.app_diagnostic_events enable row level security;
revoke all on table public.app_diagnostic_events from public, anon, authenticated;
grant all on table public.app_diagnostic_events to service_role;

-- 2. Callers now wait 60 seconds for a Host to answer before moving on.
--    Keep a ringing call valid for 75 seconds so the alert, the answer and
--    the hand-off have time to arrive. Only ringing windows change here;
--    online-presence windows are untouched.

CREATE OR REPLACE FUNCTION public.expire_host_presence()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  stale record;
begin
  update public.call_sessions
  set status = 'missed', ended_at = now(), duration_seconds = 0
  where status = 'ringing'
    and (
      created_at <= now() - interval '75 seconds'
      or not public.phone_host_is_online(host_phone)
    );

  -- The caller's app charges every started minute while a call is live.
  -- No charge for 5 minutes means the call is no longer running on the
  -- caller's device. Bill only the time covered by the last charged minute.
  for stale in
    select call.id, call.caller_phone, call.connected_at,
      greatest(
        call.connected_at,
        coalesce((
          select max(ledger.created_at)
          from public.phone_call_minute_ledger ledger
          where ledger.call_session_id = call.id
        ), call.connected_at)
      ) as last_billed_at
    from public.call_sessions call
    where call.status = 'connected' and call.connected_at is not null
  loop
    if stale.last_billed_at < now() - interval '5 minutes' then
      begin
        update public.call_sessions
        set status = 'ended',
            ended_at = now(),
            duration_seconds = greatest(0, floor(extract(epoch from
              least(now(), stale.last_billed_at + interval '60 seconds') - stale.connected_at
            ))::integer)
        where id = stale.id and status = 'connected';
        perform phone_internal.settle_phone_call(stale.id, stale.caller_phone);
      exception when others then
        raise warning 'Unable to end stale call %: %', stale.id, sqlerrm;
      end;
    end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.acknowledge_phone_host_call(input_host_phone text, input_call_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.phone_auth_matches(input_host_phone) then
    raise exception 'Phone identity must match the verified session';
  end if;

  update public.call_sessions call
  set host_received_at = coalesce(host_received_at, now())
  where call.id = input_call_id
    and case
      when call.initiator_phone = call.caller_phone then call.host_phone
      else call.caller_phone
    end = input_host_phone
    and call.status = 'ringing'
    and call.created_at > now() - interval '75 seconds'
    and public.phone_host_is_online(call.host_phone)
    and (
      call.initiator_phone = call.caller_phone
      or public.phone_member_is_online(call.caller_phone)
    );
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_host_male_members()
 RETURNS TABLE(member_phone text, display_name text, avatar_url text, member_age smallint, member_city text, member_languages text[], member_interests text[], member_bio text, availability text, available_coins numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  verified_digits text;
  viewer_phone text;
begin
  verified_digits := pg_catalog.regexp_replace(
    coalesce(auth.jwt() ->> 'phone', ''),
    '[^0-9]',
    '',
    'g'
  );
  if length(verified_digits) = 10 then
    verified_digits := '91' || verified_digits;
  end if;
  if verified_digits !~ '^91[0-9]{10}$' then
    raise exception 'An approved Host account is required';
  end if;

  viewer_phone := '+' || verified_digits;
  if not public.phone_auth_matches(viewer_phone)
     or not exists (
       select 1
       from public.phone_profiles host_profile
       join public.host_applications application
         on application.phone = host_profile.phone
        and application.status = 'approved'
       where host_profile.phone = viewer_phone
         and host_profile.gender = 'Female'
     ) then
    raise exception 'An approved Host account is required';
  end if;

  return query
  select
    profile.phone,
    coalesce(nullif(trim(profile.display_name), ''), 'Member'),
    profile.avatar_url,
    extract(year from age(current_date, profile.date_of_birth))::smallint,
    profile.city,
    profile.languages,
    profile.interests,
    profile.bio,
    case
      when exists (
        select 1
        from public.call_sessions call
        where profile.phone in (call.caller_phone, call.host_phone)
          and (
            (
              call.status = 'connected'
              and public.phone_call_has_recent_presence(
                call.caller_phone,
                call.host_phone
              )
            )
            or (
              call.status = 'ringing'
              and call.created_at >= now() - interval '75 seconds'
            )
          )
      ) then 'Busy'
      when presence.last_seen_at > now() - interval '60 seconds'
        then 'Available'
      else 'Offline'
    end,
    coalesce(wallet.coins, 0)::numeric(12, 1)
  from public.phone_profiles profile
  join public.phone_identities identity
    on identity.phone = profile.phone and identity.profile_complete
  left join public.phone_user_presence presence
    on presence.phone = profile.phone
  left join public.phone_user_admin_status account
    on account.phone = profile.phone
  left join public.phone_wallets wallet on wallet.phone = profile.phone
  where profile.gender = 'Male'
    and extract(year from age(current_date, profile.date_of_birth))
      between 18 and 120
    and coalesce(account.status, 'active') = 'active'
    and not exists (
      select 1
      from public.phone_user_blocks block
      where (block.blocker_phone = viewer_phone and block.blocked_phone = profile.phone)
         or (block.blocker_phone = profile.phone and block.blocked_phone = viewer_phone)
    )
  order by
    case
      when presence.last_seen_at > now() - interval '60 seconds' then 0
      else 1
    end,
    presence.last_seen_at desc nulls last,
    profile.display_name asc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_directory_profiles()
 RETURNS TABLE(id text, display_name text, age smallint, gender text, city text, languages text[], interests text[], bio text, availability text, avatar_url text, accent_color text, last_seen_at timestamp with time zone)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    'phone_' || replace(replace(replace(pp.phone, '+', ''), ' ', ''), '-', ''),
    coalesce(nullif(trim(ha.application_profile ->> 'name'), ''), pp.display_name),
    extract(year from age(current_date, pp.date_of_birth))::smallint,
    pp.gender,
    pp.city,
    pp.languages,
    case
      when jsonb_typeof(ha.application_profile -> 'interests') = 'array'
        then array(select jsonb_array_elements_text(ha.application_profile -> 'interests'))
      else pp.interests
    end,
    coalesce(ha.application_profile ->> 'bio', pp.bio),
    case
      when exists (
        select 1
        from public.call_sessions call
        where call.host_phone = pp.phone
          and (
            (
              call.status = 'connected'
              and public.phone_call_has_recent_presence(
                call.caller_phone,
                call.host_phone
              )
            )
            or (
              call.status = 'ringing'
              and call.created_at >= now() - interval '75 seconds'
            )
          )
      ) then 'Busy'
      when public.phone_host_is_online(pp.phone) then 'Available'
      else 'Offline'
    end,
    coalesce(nullif(trim(ha.application_profile ->> 'photo'), ''), pp.avatar_url),
    '#285647',
    case
      when presence.show_last_seen
        and presence.last_seen_at > timestamptz '2000-01-01'
        then presence.last_seen_at
      else null
    end
  from public.phone_profiles pp
  join public.host_applications ha on ha.phone = pp.phone
  left join public.phone_host_presence presence on presence.host_phone = pp.phone
  where ha.status = 'approved'
    and pp.gender = 'Female'
    and pp.date_of_birth is not null
    and extract(year from age(current_date, pp.date_of_birth)) between 18 and 120
  order by 3 asc, 2 asc;
$function$;

CREATE OR REPLACE FUNCTION phone_internal.start_phone_call(input_caller_phone text, input_host_phone text, input_call_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  session_row public.call_sessions;
  application jsonb;
  preference_enabled boolean;
  available_coins numeric(12, 1);
  first_minute_cost numeric(12, 1);
begin
  if input_caller_phone is null or input_host_phone is null
     or input_caller_phone = input_host_phone
     or input_caller_phone !~ '^[+]91[0-9]{10}$'
     or input_host_phone !~ '^[+]91[0-9]{10}$'
     or input_call_type not in ('audio', 'video') then
    raise exception 'Invalid call request';
  end if;
  if not public.phone_auth_matches(input_caller_phone) then
    raise exception 'Phone identity must match the verified session';
  end if;
  if exists (
    select 1 from public.phone_user_blocks block
    where (block.blocker_phone = input_caller_phone and block.blocked_phone = input_host_phone)
       or (block.blocker_phone = input_host_phone and block.blocked_phone = input_caller_phone)
  ) then raise exception 'Calls are unavailable for this connection'; end if;

  if not exists (
    select 1
    from public.phone_identities identity
    left join public.phone_profiles profile on profile.phone = identity.phone
    where identity.phone = input_caller_phone and identity.profile_complete
      and coalesce(profile.gender, identity.profile ->> 'gender') = 'Male'
  ) then raise exception 'Only male users can start Host calls'; end if;

  perform pg_advisory_xact_lock(hashtextextended(least(input_caller_phone, input_host_phone), 0));
  perform pg_advisory_xact_lock(hashtextextended(greatest(input_caller_phone, input_host_phone), 0));

  select host.application_profile,
         case input_call_type
           when 'audio' then coalesce(presence.accepting_audio_calls, true)
           when 'video' then coalesce(presence.accepting_video_calls, true)
         end
    into application, preference_enabled
  from public.phone_profiles profile
  join public.host_applications host on host.phone = profile.phone
  left join public.phone_host_presence presence on presence.host_phone = host.phone
  where profile.phone = input_host_phone
    and profile.gender = 'Female'
    and host.status = 'approved';
  if not found then raise exception 'The selected user is not an approved Host'; end if;
  if not preference_enabled
     or not coalesce((application ->> input_call_type)::boolean, false) then
    raise exception 'This Host does not accept % calls', input_call_type;
  end if;
  if not public.phone_host_is_online(input_host_phone) then
    raise exception 'Host is offline';
  end if;

  update public.call_sessions
  set status = 'missed', ended_at = now(), duration_seconds = 0
  where status = 'ringing'
    and created_at < now() - interval '75 seconds'
    and (caller_phone in (input_caller_phone, input_host_phone)
      or host_phone in (input_caller_phone, input_host_phone));

  update public.call_sessions
  set status = 'cancelled', ended_at = now(), duration_seconds = 0
  where initiator_phone = input_caller_phone and status = 'ringing';

  if exists (
    select 1 from public.call_sessions
    where (caller_phone in (input_caller_phone, input_host_phone)
       or host_phone in (input_caller_phone, input_host_phone))
      and status in ('ringing', 'connected')
  ) then raise exception 'You or the selected user is already on a call'; end if;

  first_minute_cost := case input_call_type when 'video' then 40.0 else 20.0 end;
  select coalesce(wallet.coins, 0) into available_coins
  from public.phone_wallets wallet
  where wallet.phone = input_caller_phone;
  if coalesce(available_coins, 0) < first_minute_cost then
    raise exception 'Insufficient coins for the first call minute';
  end if;

  insert into public.call_sessions (caller_phone, host_phone, call_type, status, room_id)
  values (input_caller_phone, input_host_phone, input_call_type, 'ringing',
    'aasai-' || replace(gen_random_uuid()::text, '-', ''))
  returning * into session_row;
  return jsonb_build_object('id', session_row.id, 'room_id', session_row.room_id,
    'status', session_row.status, 'call_type', session_row.call_type);
end;
$function$;

CREATE OR REPLACE FUNCTION phone_internal.start_host_member_call(input_member_phone text, input_call_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  verified_digits text;
  host_phone_value text;
  session_row public.call_sessions;
  application jsonb;
  preference_enabled boolean;
  available_coins numeric(12, 1);
  first_minute_cost numeric(12, 1);
begin
  if input_member_phone is null or input_member_phone !~ '^[+]91[0-9]{10}$'
     or input_call_type not in ('audio', 'video') then
    raise exception 'Invalid call request';
  end if;

  verified_digits := pg_catalog.regexp_replace(
    coalesce(auth.jwt() ->> 'phone', ''),
    '[^0-9]',
    '',
    'g'
  );
  if length(verified_digits) = 10 then
    verified_digits := '91' || verified_digits;
  end if;
  if verified_digits !~ '^91[0-9]{10}$' then
    raise exception 'An approved Host account is required';
  end if;
  host_phone_value := '+' || verified_digits;
  if not public.phone_auth_matches(host_phone_value) then
    raise exception 'Phone identity must match the verified session';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(least(host_phone_value, input_member_phone), 0));
  perform pg_advisory_xact_lock(hashtextextended(greatest(host_phone_value, input_member_phone), 0));

  select host.application_profile,
         case input_call_type
           when 'audio' then coalesce(presence.accepting_audio_calls, true)
           when 'video' then coalesce(presence.accepting_video_calls, true)
         end
    into application, preference_enabled
  from public.phone_profiles profile
  join public.host_applications host on host.phone = profile.phone
  left join public.phone_host_presence presence on presence.host_phone = host.phone
  where profile.phone = host_phone_value
    and profile.gender = 'Female'
    and host.status = 'approved';
  if not found then raise exception 'An approved Host account is required'; end if;
  if not preference_enabled
     or not coalesce((application ->> input_call_type)::boolean, false) then
    raise exception 'This Host does not accept % calls', input_call_type;
  end if;
  if not public.phone_host_is_online(host_phone_value) then
    raise exception 'Host is offline';
  end if;

  if not exists (
    select 1
    from public.phone_identities identity
    join public.phone_profiles member on member.phone = identity.phone
    left join public.phone_user_admin_status account on account.phone = member.phone
    where identity.phone = input_member_phone
      and identity.profile_complete
      and member.gender = 'Male'
      and extract(year from age(current_date, member.date_of_birth)) between 18 and 120
      and coalesce(account.status, 'active') = 'active'
  ) then
    raise exception 'This member is unavailable';
  end if;
  if not public.phone_member_is_online(input_member_phone) then
    raise exception 'Member is offline';
  end if;
  if exists (
    select 1 from public.phone_user_blocks block
    where (block.blocker_phone = host_phone_value and block.blocked_phone = input_member_phone)
       or (block.blocker_phone = input_member_phone and block.blocked_phone = host_phone_value)
  ) then raise exception 'Calls are unavailable for this connection'; end if;

  update public.call_sessions as call
  set status = 'missed', ended_at = now(), duration_seconds = 0
  where call.status = 'ringing'
    and call.created_at < now() - interval '75 seconds'
    and (call.caller_phone in (host_phone_value, input_member_phone)
      or call.host_phone in (host_phone_value, input_member_phone));

  update public.call_sessions as call
  set status = 'cancelled', ended_at = now(), duration_seconds = 0
  where call.initiator_phone = host_phone_value and call.status = 'ringing';

  if exists (
    select 1 from public.call_sessions as call
    where (call.caller_phone in (host_phone_value, input_member_phone)
       or call.host_phone in (host_phone_value, input_member_phone))
      and call.status in ('ringing', 'connected')
  ) then raise exception 'You or this member is already on a call'; end if;

  first_minute_cost := case input_call_type when 'video' then 40.0 else 20.0 end;
  select coalesce(wallet.coins, 0) into available_coins
  from public.phone_wallets wallet
  where wallet.phone = input_member_phone;
  if coalesce(available_coins, 0) < first_minute_cost then
    raise exception 'This member does not have enough coins for the first call minute';
  end if;

  insert into public.call_sessions (
    caller_phone, host_phone, initiator_phone, call_type, status, room_id
  )
  values (
    input_member_phone, host_phone_value, host_phone_value, input_call_type, 'ringing',
    'aasai-' || replace(gen_random_uuid()::text, '-', '')
  )
  returning * into session_row;
  return jsonb_build_object('id', session_row.id, 'room_id', session_row.room_id,
    'status', session_row.status, 'call_type', session_row.call_type);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_incoming_phone_call(input_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  incoming_call jsonb;
begin
  if not public.phone_auth_matches(input_phone) then
    raise exception 'Phone identity must match the verified session';
  end if;

  select jsonb_build_object(
    'id', call.id,
    'caller_phone', call.initiator_phone,
    'caller_name', coalesce(
      nullif(trim(host.application_profile ->> 'name'), ''),
      nullif(trim(caller.display_name), ''),
      nullif(caller.username, ''),
      'Aasai Talk member'
    ),
    'call_type', call.call_type,
    'room_id', call.room_id
  )
  into incoming_call
  from public.call_sessions call
  left join public.phone_profiles caller
    on caller.phone = call.initiator_phone
  left join public.host_applications host
    on host.phone = call.initiator_phone and host.status = 'approved'
  where case
      when call.initiator_phone = call.caller_phone then call.host_phone
      else call.caller_phone
    end = input_phone
    and call.status = 'ringing'
    and call.created_at >= now() - interval '75 seconds'
    and not exists (
      select 1 from public.phone_user_blocks block
      where (block.blocker_phone = call.host_phone and block.blocked_phone = call.caller_phone)
         or (block.blocker_phone = call.caller_phone and block.blocked_phone = call.host_phone)
    )
  order by call.created_at desc
  limit 1;
  return incoming_call;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_phone_call(input_session_id uuid, input_phone text, input_status text, input_duration_seconds integer DEFAULT 0)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  session_row public.call_sessions;
  invited_phone text;
begin
  if input_status is null
     or input_status not in ('connected', 'ended', 'missed', 'rejected', 'cancelled')
     or input_duration_seconds is null
     or input_duration_seconds < 0 then
    raise exception 'Invalid call status';
  end if;
  if not public.phone_auth_matches(input_phone) then
    raise exception 'Phone identity must match the verified session';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(call.host_phone, 0))
  from public.call_sessions call
  where call.id = input_session_id;

  select * into session_row from public.call_sessions
  where id = input_session_id and input_phone in (caller_phone, host_phone)
  for update;
  if not found then
    raise exception 'Call session not found';
  end if;

  invited_phone := case
    when session_row.initiator_phone = session_row.caller_phone
      then session_row.host_phone
    else session_row.caller_phone
  end;

  if input_status = 'connected' then
    if input_phone <> invited_phone then
      raise exception 'Only the invited participant can accept this call';
    end if;
    if session_row.status <> 'ringing' then return; end if;
    if not public.phone_host_is_online(session_row.host_phone) then
      raise exception 'Host is offline';
    end if;
    if invited_phone = session_row.caller_phone
       and not public.phone_member_is_online(session_row.caller_phone) then
      raise exception 'Member is offline';
    end if;
    if session_row.created_at < now() - interval '75 seconds' then
      raise exception 'This call invitation has expired';
    end if;
  elsif input_status in ('missed', 'rejected', 'cancelled') then
    if session_row.status <> 'ringing' then return; end if;
    if input_status = 'rejected' and input_phone <> invited_phone then
      raise exception 'Only the invited participant can decline this call';
    end if;
    if input_status = 'cancelled' and input_phone <> session_row.initiator_phone then
      raise exception 'Only the caller can cancel this call';
    end if;
  elsif input_status = 'ended' and session_row.status <> 'connected' then
    return;
  end if;

  update public.call_sessions
  set status = input_status,
      connected_at = case when input_status = 'connected' then coalesce(connected_at, now()) else connected_at end,
      started_at = case when input_status = 'connected' then coalesce(started_at, now()) else started_at end,
      ended_at = case when input_status <> 'connected' then now() else ended_at end,
      duration_seconds = case when input_status <> 'connected'
        then case when connected_at is null then 0 else greatest(0, floor(extract(epoch from now() - connected_at))::integer) end
        else duration_seconds end
  where id = input_session_id;

  if input_status = 'ended' then
    perform public.settle_phone_call(input_session_id, session_row.caller_phone);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION phone_internal.get_phone_call_status(input_session_id uuid, input_phone text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result text;
begin
  update public.call_sessions set status = 'missed', ended_at = now()
  where id = input_session_id and input_phone in (caller_phone, host_phone)
    and status = 'ringing' and created_at < now() - interval '75 seconds';
  select status into result from public.call_sessions
  where id = input_session_id and input_phone in (caller_phone, host_phone);
  if not found then raise exception 'Call session not found'; end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_host_online_male_members()
 RETURNS TABLE(member_phone text, username text, availability text, available_coins numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  verified_digits text;
  viewer_phone text;
begin
  verified_digits := pg_catalog.regexp_replace(
    coalesce(auth.jwt() ->> 'phone', ''),
    '[^0-9]',
    '',
    'g'
  );
  if length(verified_digits) = 10 then
    verified_digits := '91' || verified_digits;
  end if;
  if verified_digits !~ '^91[0-9]{10}$' then
    raise exception 'An approved Host account is required';
  end if;

  viewer_phone := '+' || verified_digits;
  if not public.phone_auth_matches(viewer_phone)
     or not exists (
       select 1
       from public.phone_profiles host_profile
       join public.host_applications application
         on application.phone = host_profile.phone
        and application.status = 'approved'
       where host_profile.phone = viewer_phone
         and host_profile.gender = 'Female'
     ) then
    raise exception 'An approved Host account is required';
  end if;

  return query
  select
    profile.phone,
    coalesce(
      nullif(profile.username, ''),
      'member_' || substr(md5(profile.phone), 1, 8)
    ),
    case when exists (
      select 1
      from public.call_sessions call
      where profile.phone in (call.caller_phone, call.host_phone)
        and (
          (
            call.status = 'connected'
            and public.phone_call_has_recent_presence(
              call.caller_phone,
              call.host_phone
            )
          )
          or (
            call.status = 'ringing'
            and call.created_at >= now() - interval '75 seconds'
          )
        )
    ) then 'Busy' else 'Available' end,
    coalesce(wallet.coins, 0)::numeric(12, 1)
  from public.phone_user_presence presence
  join public.phone_profiles profile on profile.phone = presence.phone
  join public.phone_identities identity
    on identity.phone = profile.phone and identity.profile_complete
  left join public.phone_user_admin_status account
    on account.phone = profile.phone
  left join public.phone_wallets wallet on wallet.phone = profile.phone
  where profile.gender = 'Male'
    and extract(year from age(current_date, profile.date_of_birth))
      between 18 and 120
    and presence.last_seen_at > now() - interval '60 seconds'
    and coalesce(account.status, 'active') = 'active'
    and not exists (
      select 1
      from public.phone_user_blocks block
      where (block.blocker_phone = viewer_phone and block.blocked_phone = profile.phone)
         or (block.blocker_phone = profile.phone and block.blocked_phone = viewer_phone)
    )
  order by presence.last_seen_at desc, profile.username asc;
end;
$function$;
