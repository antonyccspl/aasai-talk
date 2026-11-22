begin;

create or replace function public.phone_call_has_recent_presence(
  input_caller_phone text,
  input_host_phone text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1
      from public.phone_user_presence presence
      where presence.phone = input_caller_phone
        and presence.last_seen_at > now() - interval '5 minutes'
    )
    and exists (
      select 1
      from public.phone_host_presence presence
      where presence.host_phone = input_host_phone
        and presence.last_seen_at > now() - interval '5 minutes'
    );
$$;

revoke all on function public.phone_call_has_recent_presence(text, text)
  from public, anon, authenticated;
grant execute on function public.phone_call_has_recent_presence(text, text)
  to service_role;

create or replace function public.expire_stale_phone_calls()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  expired integer;
begin
  update public.call_sessions call
  set status = 'cancelled',
      ended_at = now(),
      duration_seconds = 0
  where call.status = 'connected'
    and call.connected_at is not null
    and call.connected_at < now() - interval '5 minutes'
    and (
      not exists (
        select 1
        from public.phone_user_presence presence
        where presence.phone = call.caller_phone
          and presence.last_seen_at > now() - interval '5 minutes'
      )
      or not exists (
        select 1
        from public.phone_host_presence presence
        where presence.host_phone = call.host_phone
          and presence.last_seen_at > now() - interval '5 minutes'
      )
    );

  get diagnostics expired = row_count;
  return expired;
end;
$$;

revoke all on function public.expire_stale_phone_calls() from public, anon, authenticated;
grant execute on function public.expire_stale_phone_calls() to service_role;

create or replace function public.expire_host_presence()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.call_sessions
  set status = 'missed', ended_at = now(), duration_seconds = 0
  where status = 'ringing'
    and (
      created_at <= now() - interval '60 seconds'
      or not public.phone_host_is_online(host_phone)
    );

  perform public.expire_stale_phone_calls();
end;
$$;

revoke all on function public.expire_host_presence() from public, anon, authenticated;
grant execute on function public.expire_host_presence() to service_role;

create or replace function public.get_public_directory_profiles()
returns table (
  id text,
  display_name text,
  age smallint,
  gender text,
  city text,
  languages text[],
  interests text[],
  bio text,
  availability text,
  avatar_url text,
  accent_color text,
  last_seen_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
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
              and call.created_at >= now() - interval '60 seconds'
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
$$;

revoke all on function public.get_public_directory_profiles()
  from public, anon, authenticated;
grant execute on function public.get_public_directory_profiles()
  to anon, authenticated;

create or replace function public.get_host_online_male_members()
returns table (
  member_phone text,
  username text,
  availability text,
  available_coins numeric
)
language plpgsql
security definer
set search_path = ''
as $$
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
            and call.created_at >= now() - interval '60 seconds'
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
$$;

revoke all on function public.get_host_online_male_members()
  from public, anon, authenticated;
grant execute on function public.get_host_online_male_members()
  to authenticated, service_role;

create or replace function public.get_host_male_members()
returns table (
  member_phone text,
  display_name text,
  avatar_url text,
  member_age smallint,
  member_city text,
  member_languages text[],
  member_interests text[],
  member_bio text,
  availability text,
  available_coins numeric
)
language plpgsql
security definer
set search_path = ''
as $$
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
              and call.created_at >= now() - interval '60 seconds'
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
$$;

revoke all on function public.get_host_male_members()
  from public, anon, authenticated;
grant execute on function public.get_host_male_members()
  to authenticated, service_role;

select public.expire_stale_phone_calls();

notify pgrst, 'reload schema';

commit;
