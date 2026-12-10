-- Explore lists Hosts by who can take a call now: available first, then busy,
-- then offline. Within each group the most recently online come first.
-- Hosts with the app open send a heartbeat every few seconds, so they are
-- treated as one "online now" group in a steady order (by name); otherwise
-- the list would reshuffle on every refresh.
begin;

create or replace function public.get_public_directory_profiles()
 returns table(id text, display_name text, age smallint, gender text, city text, languages text[], interests text[], bio text, availability text, avatar_url text, accent_color text, last_seen_at timestamp with time zone)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  with hosts as (
    select
      'phone_' || replace(replace(replace(pp.phone, '+', ''), ' ', ''), '-', '') as id,
      coalesce(nullif(trim(ha.application_profile ->> 'name'), ''), pp.display_name) as display_name,
      extract(year from age(current_date, pp.date_of_birth))::smallint as age,
      pp.gender,
      pp.city,
      pp.languages,
      case
        when jsonb_typeof(ha.application_profile -> 'interests') = 'array'
          then array(select jsonb_array_elements_text(ha.application_profile -> 'interests'))
        else pp.interests
      end as interests,
      coalesce(ha.application_profile ->> 'bio', pp.bio) as bio,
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
      end as availability,
      coalesce(nullif(trim(ha.application_profile ->> 'photo'), ''), pp.avatar_url) as avatar_url,
      '#285647'::text as accent_color,
      case
        when presence.show_last_seen
          and presence.last_seen_at > timestamptz '2000-01-01'
          then presence.last_seen_at
        else null
      end as last_seen_at,
      presence.last_seen_at as seen_at
    from public.phone_profiles pp
    join public.host_applications ha on ha.phone = pp.phone
    left join public.phone_host_presence presence on presence.host_phone = pp.phone
    where ha.status = 'approved'
      and pp.gender = 'Female'
      and pp.date_of_birth is not null
      and extract(year from age(current_date, pp.date_of_birth)) between 18 and 120
  )
  select id, display_name, age, gender, city, languages, interests, bio,
    availability, avatar_url, accent_color, last_seen_at
  from hosts
  order by
    case availability when 'Available' then 0 when 'Busy' then 1 else 2 end,
    case when seen_at > now() - interval '2 minutes' then 0 else 1 end,
    case when seen_at > now() - interval '2 minutes' then null else seen_at end desc nulls last,
    display_name asc;
$function$;

commit;
