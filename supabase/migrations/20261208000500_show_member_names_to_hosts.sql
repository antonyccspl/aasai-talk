-- Hosts see male members by name (and photo), as they already do on Host
-- Explore, instead of only their @username. Affects the conversation list,
-- call history, call summary and the host dashboard recent calls.

CREATE OR REPLACE FUNCTION phone_internal.get_phone_conversations(input_phone text)
 RETURNS TABLE(other_phone text, last_text text, last_created_at timestamp with time zone, other_username text, other_display_name text, other_avatar_url text, other_is_host boolean)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with ranked as (
    select
      case when message.sender_phone = input_phone then message.recipient_phone else message.sender_phone end as other_phone,
      message.text,
      message.created_at,
      row_number() over (
        partition by case when message.sender_phone = input_phone then message.recipient_phone else message.sender_phone end
        order by message.created_at desc
      ) as position
    from public.phone_messages message
    where message.sender_phone = input_phone or message.recipient_phone = input_phone
  ), last_messages as (
    select * from ranked where position = 1
  )
  select
    message.other_phone,
    message.text,
    message.created_at,
    coalesce(nullif(profile.username, ''), 'Caller'),
    case
      when other_host.is_host then coalesce(nullif(trim(other_host.application_profile ->> 'name'), ''), profile.display_name)
      else profile.display_name
    end,
    case
      when other_host.is_host then coalesce(nullif(trim(other_host.application_profile ->> 'photo'), ''), profile.avatar_url)
      else profile.avatar_url
    end,
    coalesce(other_host.is_host, false)
  from last_messages message
  left join public.phone_profiles profile on profile.phone = message.other_phone
  left join lateral (
    select true as is_host, application_profile
    from public.host_applications
    where phone = message.other_phone and status = 'approved'
    limit 1
  ) other_host on true
  cross join lateral (
    select exists (
      select 1 from public.host_applications
      where phone = input_phone and status = 'approved'
    ) as is_host
  ) requester_host
  where not exists (
    select 1 from public.phone_user_blocks block
    where (block.blocker_phone = input_phone and block.blocked_phone = message.other_phone)
       or (block.blocker_phone = message.other_phone and block.blocked_phone = input_phone)
  )
  order by message.created_at desc;
$function$;

CREATE OR REPLACE FUNCTION phone_internal.get_phone_call_history(input_phone text, input_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, other_phone text, call_type text, status text, duration_seconds integer, incoming boolean, created_at timestamp with time zone, counterpart_username text, counterpart_display_name text, counterpart_avatar_url text, counterpart_is_host boolean, counterpart_last_seen_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  requester_gender text;
  requester_is_host boolean;
begin
  if input_phone is null or length(input_phone) <> 13
    or left(input_phone, 3) <> '+91'
    or substring(input_phone from 4) !~ '^[0-9]{10}$' then
    raise exception 'Invalid phone';
  end if;

  select profile.gender into requester_gender
  from public.phone_profiles profile
  where profile.phone = input_phone;
  select exists (
    select 1 from public.host_applications application
    where application.phone = input_phone and application.status = 'approved'
  ) into requester_is_host;

  return query
  select recent.id,
    case when recent.caller_phone = input_phone
      then recent.host_phone else recent.caller_phone end,
    recent.call_type,
    recent.status,
    recent.duration_seconds,
    recent.incoming,
    recent.created_at,
    coalesce(nullif(profile.username, ''), 'member_' || substr(md5(profile.phone), 1, 8)),
    case
      when application.phone is not null then coalesce(nullif(trim(application.application_profile ->> 'name'), ''), profile.display_name)
      else profile.display_name
    end,
    case
      when application.phone is not null then coalesce(nullif(trim(application.application_profile ->> 'photo'), ''), profile.avatar_url)
      else profile.avatar_url
    end,
    application.phone is not null,
    case
      when requester_gender = 'Male'
        and application.phone is not null
        and presence.show_last_seen
        and presence.last_seen_at > timestamptz '2000-01-01'
        then presence.last_seen_at
      else null
    end
  from (
    select call.*,
      call.initiator_phone <> input_phone as incoming
    from public.call_sessions call
    where input_phone in (call.caller_phone, call.host_phone)
      and call.status in ('ended', 'missed', 'rejected', 'cancelled')
    order by call.created_at desc
    limit least(greatest(coalesce(input_limit, 50), 1), 100)
  ) recent
  join public.phone_profiles profile
    on profile.phone = case when recent.caller_phone = input_phone
      then recent.host_phone else recent.caller_phone end
  left join public.host_applications application
    on application.phone = profile.phone and application.status = 'approved'
  left join public.phone_host_presence presence
    on presence.host_phone = profile.phone
  order by recent.created_at desc;
end;
$function$;

CREATE OR REPLACE FUNCTION phone_internal.get_phone_call_summary(input_session_id uuid, input_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  call_row public.call_sessions;
  counterpart public.phone_profiles;
  counterpart_application jsonb;
  counterpart_is_host boolean := false;
  viewer_is_host boolean := false;
  total_coins bigint;
  counterpart_phone text;
  counterpart_username text;
  counterpart_display_name text;
  counterpart_avatar_url text;
begin
  select * into call_row from public.call_sessions
  where id = input_session_id and input_phone in (caller_phone, host_phone);
  if not found then raise exception 'Call session not found'; end if;

  counterpart_phone := case when input_phone = call_row.caller_phone then call_row.host_phone else call_row.caller_phone end;
  viewer_is_host := input_phone = call_row.host_phone;
  select * into counterpart from public.phone_profiles where phone = counterpart_phone;
  select application_profile into counterpart_application
  from public.host_applications
  where phone = counterpart_phone and status = 'approved';
  counterpart_is_host := found;
  counterpart_username := coalesce(nullif(counterpart.username, ''), 'member_' || substr(md5(counterpart_phone), 1, 8));
  if counterpart_is_host then
    counterpart_display_name := coalesce(nullif(trim(counterpart_application ->> 'name'), ''), counterpart.display_name);
    counterpart_avatar_url := coalesce(nullif(trim(counterpart_application ->> 'photo'), ''), counterpart.avatar_url);
  else
    counterpart_display_name := counterpart.display_name;
    counterpart_avatar_url := counterpart.avatar_url;
  end if;

  select coalesce(sum(charged), 0)::bigint into total_coins from (
    select -coin_delta as charged from public.phone_call_minute_ledger
      where call_session_id = input_session_id and phone = call_row.caller_phone
    union all
    select -coin_delta from public.phone_call_mode_switch_ledger
      where call_session_id = input_session_id and phone = call_row.caller_phone
    union all
    select -coin_delta from public.phone_wallet_ledger
      where call_session_id = input_session_id and phone = call_row.caller_phone
  ) charges;

  return jsonb_build_object(
    'id', call_row.id,
    'call_type', call_row.call_type,
    'status', call_row.status,
    'duration_seconds', call_row.duration_seconds,
    'coins_charged', total_coins,
    'connected', call_row.connected_at is not null,
    'counterpart_username', counterpart_username,
    'counterpart_display_name', counterpart_display_name,
    'counterpart_avatar_url', counterpart_avatar_url,
    'counterpart_is_host', counterpart_is_host
  );
end;
$function$;

CREATE OR REPLACE FUNCTION phone_internal.get_phone_host_dashboard(input_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(input_phone, '') !~ '^\+91[0-9]{10}$' then
    raise exception 'Invalid phone';
  end if;

  return jsonb_build_object(
    'today_calls', (
      select count(*) from public.host_call_time_ledger
      where host_phone = input_phone and call_date = current_date
    ) + (
      select count(*) from public.call_sessions
      where host_phone = input_phone and status = 'connected' and connected_at >= current_date
    ),
    'today_seconds', coalesce((
      select sum(duration_seconds) from public.host_call_time_ledger
      where host_phone = input_phone and call_date = current_date
    ), 0) + coalesce((
      select sum(greatest(0, floor(extract(epoch from now() - connected_at))::integer))
      from public.call_sessions
      where host_phone = input_phone and status = 'connected' and connected_at >= current_date
    ), 0),
    'today_earnings_paise', coalesce((
      select sum(earnings_paise) from public.phone_host_earnings_ledger
      where host_phone = input_phone and created_at >= current_date
    ), 0),
    'total_calls', (
      select count(*) from public.host_call_time_ledger where host_phone = input_phone
    ),
    'total_earnings_paise', coalesce((
      select sum(earnings_paise) from public.phone_host_earnings_ledger
      where host_phone = input_phone
    ), 0),
    'total_withdrawn_paise', coalesce((
      select sum(amount_paise) from public.phone_host_withdrawals
      where host_phone = input_phone and status = 'completed'
    ), 0),
    'available_earnings_paise', greatest(0, coalesce((
      select sum(earnings_paise) from public.phone_host_earnings_ledger
      where host_phone = input_phone
    ), 0) - coalesce((
      select sum(amount_paise) from public.phone_host_withdrawals
      where host_phone = input_phone and status in ('pending', 'in_review', 'processing', 'completed')
    ), 0)),
    'active_calls', (
      select count(*) from public.call_sessions where host_phone = input_phone and status = 'connected'
    ),
    'missed_calls', (
      select count(*) from public.call_sessions where host_phone = input_phone and status in ('missed', 'rejected')
    ),
    'recent_calls', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', recent.id,
        'caller_username', coalesce(nullif(caller.username, ''), 'member_' || substr(md5(recent.caller_phone), 1, 8)),
        'caller_display_name', nullif(trim(caller.display_name), ''),
        'caller_avatar_url', nullif(trim(caller.avatar_url), ''),
        'call_type', recent.call_type,
        'status', recent.status,
        'duration_seconds', recent.duration_seconds,
        'created_at', recent.created_at
      ) order by recent.created_at desc)
      from (
        select id, caller_phone, call_type, status, duration_seconds, created_at
        from public.call_sessions
        where host_phone = input_phone and status in ('ended', 'missed', 'rejected')
        order by created_at desc
        limit 5
      ) recent
      left join public.phone_profiles caller on caller.phone = recent.caller_phone
    ), '[]'::jsonb)
  );
end;
$function$;
