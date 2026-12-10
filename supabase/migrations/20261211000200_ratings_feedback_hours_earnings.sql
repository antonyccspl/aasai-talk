-- Phase 2 improvements:
-- 1. Call feedback: after a connected call, each side can say how the call
--    went (good / poor with reasons). The member can also rate the Host
--    1-5 stars. One answer per person per call; it can be changed for 7 days.
-- 2. Explore shows a Host's average stars once they have 5+ ratings in the
--    last 180 days. Well-rated Hosts move up a little within the same
--    availability group; poorly rated ones move down a little.
-- 3. Hosts can set their usual online hours (India time), shown to members.
-- 4. Host earnings summary for the dashboard: today, this week, this month,
--    the last 14 days, and money waiting to be paid out.
begin;

-- 1. Call feedback -----------------------------------------------------------
create table if not exists public.phone_call_feedback (
  call_session_id uuid not null references public.call_sessions(id) on delete cascade,
  rater_phone text not null references public.phone_identities(phone) on update cascade on delete cascade,
  rating smallint check (rating between 1 and 5),
  quality text check (quality in ('good', 'poor')),
  issues text[] not null default '{}'
    check (cardinality(issues) <= 5
      and issues <@ array['audio', 'video', 'dropped', 'behaviour', 'other']::text[]),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (call_session_id, rater_phone),
  check (rating is not null or quality is not null)
);
create index if not exists phone_call_feedback_created_idx
  on public.phone_call_feedback (created_at desc);
alter table public.phone_call_feedback enable row level security;
revoke all on public.phone_call_feedback from public, anon, authenticated;

create or replace function public.submit_phone_call_feedback(
  input_phone text,
  input_call_id uuid,
  input_rating smallint,
  input_quality text,
  input_issues text[]
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  call_row public.call_sessions%rowtype;
  clean_issues text[] := coalesce(input_issues, '{}');
begin
  perform phone_internal.assert_phone_access(input_phone);
  select * into call_row from public.call_sessions where id = input_call_id;
  if not found or input_phone not in (call_row.caller_phone, call_row.host_phone) then
    raise exception 'Call not found.' using errcode = 'P0002';
  end if;
  if call_row.connected_at is null or call_row.status in ('ringing', 'connected') then
    raise exception 'Feedback is only for calls that connected and ended.' using errcode = '22023';
  end if;
  if call_row.created_at < now() - interval '7 days' then
    raise exception 'Feedback can be given up to 7 days after a call.' using errcode = '22023';
  end if;
  if input_rating is not null and input_phone <> call_row.caller_phone then
    raise exception 'Only the member can rate the Host.' using errcode = '22023';
  end if;
  if input_rating is null and input_quality is null then
    raise exception 'Choose a rating or how the call went.' using errcode = '22023';
  end if;
  insert into public.phone_call_feedback (call_session_id, rater_phone, rating, quality, issues)
  values (input_call_id, input_phone, input_rating, input_quality, clean_issues)
  on conflict (call_session_id, rater_phone) do update
    set rating = coalesce(excluded.rating, public.phone_call_feedback.rating),
        quality = coalesce(excluded.quality, public.phone_call_feedback.quality),
        issues = excluded.issues,
        updated_at = now();
  return true;
end;
$$;

revoke all on function public.submit_phone_call_feedback(text, uuid, smallint, text, text[]) from public, anon, authenticated;
grant execute on function public.submit_phone_call_feedback(text, uuid, smallint, text, text[]) to anon, authenticated;

-- Ratings a Host received in the last 180 days.
create or replace function public.phone_host_rating_stats(input_host_phone text)
returns table (rating_avg numeric, rating_count integer)
language sql
stable
security definer
set search_path = ''
as $$
  select round(avg(feedback.rating)::numeric, 1), count(*)::integer
  from public.phone_call_feedback feedback
  join public.call_sessions call on call.id = feedback.call_session_id
  where call.host_phone = input_host_phone
    and feedback.rater_phone = call.caller_phone
    and feedback.rating is not null
    and feedback.created_at > now() - interval '180 days';
$$;
revoke all on function public.phone_host_rating_stats(text) from public, anon, authenticated;
grant execute on function public.phone_host_rating_stats(text) to service_role;

-- 3. Usual online hours ------------------------------------------------------
alter table public.phone_host_presence
  add column if not exists usual_online_start smallint check (usual_online_start between 0 and 1439),
  add column if not exists usual_online_end smallint check (usual_online_end between 0 and 1439);

create or replace function public.set_phone_host_usual_hours(
  input_phone text,
  input_start smallint,
  input_end smallint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform phone_internal.assert_phone_access(input_phone);
  if not exists (
    select 1 from public.host_applications where phone = input_phone and status = 'approved'
  ) then
    raise exception 'Only approved Hosts can set online hours.' using errcode = '22023';
  end if;
  if (input_start is null) <> (input_end is null) then
    raise exception 'Choose both a start and an end time.' using errcode = '22023';
  end if;
  if input_start is not null and (
    input_start not between 0 and 1439 or input_end not between 0 and 1439 or input_start = input_end
  ) then
    raise exception 'Choose a start and end time that are different.' using errcode = '22023';
  end if;
  -- A new row must not make the Host look "seen just now".
  insert into public.phone_host_presence (host_phone, last_seen_at, usual_online_start, usual_online_end)
  values (input_phone, timestamptz '1970-01-01', input_start, input_end)
  on conflict (host_phone) do update
    set usual_online_start = excluded.usual_online_start,
        usual_online_end = excluded.usual_online_end;
  return true;
end;
$$;

create or replace function public.get_phone_host_usual_hours(input_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform phone_internal.assert_phone_access(input_phone);
  select jsonb_build_object('start', usual_online_start, 'end', usual_online_end)
  into result
  from public.phone_host_presence where host_phone = input_phone;
  return coalesce(result, jsonb_build_object('start', null, 'end', null));
end;
$$;

revoke all on function public.set_phone_host_usual_hours(text, smallint, smallint) from public, anon, authenticated;
grant execute on function public.set_phone_host_usual_hours(text, smallint, smallint) to anon, authenticated;
revoke all on function public.get_phone_host_usual_hours(text) from public, anon, authenticated;
grant execute on function public.get_phone_host_usual_hours(text) to anon, authenticated;

-- 2 + 3. Explore: ratings, usual hours, gentle rating order ------------------
drop function if exists public.get_public_directory_profiles();
create function public.get_public_directory_profiles()
 returns table(
   id text, display_name text, age smallint, gender text, city text,
   languages text[], interests text[], bio text, availability text,
   avatar_url text, accent_color text, last_seen_at timestamp with time zone,
   rating_avg numeric, rating_count integer,
   usual_online_start smallint, usual_online_end smallint
 )
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  with ratings as (
    select call.host_phone,
      round(avg(feedback.rating)::numeric, 1) as rating_avg,
      count(*)::integer as rating_count
    from public.phone_call_feedback feedback
    join public.call_sessions call on call.id = feedback.call_session_id
    where feedback.rater_phone = call.caller_phone
      and feedback.rating is not null
      and feedback.created_at > now() - interval '180 days'
    group by call.host_phone
  ),
  hosts as (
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
      presence.last_seen_at as seen_at,
      case when coalesce(ratings.rating_count, 0) >= 5 then ratings.rating_avg end as rating_avg,
      coalesce(ratings.rating_count, 0) as rating_count,
      presence.usual_online_start,
      presence.usual_online_end
    from public.phone_profiles pp
    join public.host_applications ha on ha.phone = pp.phone
    left join public.phone_host_presence presence on presence.host_phone = pp.phone
    left join ratings on ratings.host_phone = pp.phone
    where ha.status = 'approved'
      and pp.gender = 'Female'
      and pp.date_of_birth is not null
      and extract(year from age(current_date, pp.date_of_birth)) between 18 and 120
  )
  select id, display_name, age, gender, city, languages, interests, bio,
    availability, avatar_url, accent_color, last_seen_at,
    rating_avg, rating_count, usual_online_start, usual_online_end
  from hosts
  order by
    case availability when 'Available' then 0 when 'Busy' then 1 else 2 end,
    case when seen_at > now() - interval '2 minutes' then 0 else 1 end,
    case when rating_avg >= 4.5 then 0 when rating_avg < 3 then 2 else 1 end,
    case when seen_at > now() - interval '2 minutes' then null else seen_at end desc nulls last,
    display_name asc;
$function$;

revoke all on function public.get_public_directory_profiles() from public;
grant execute on function public.get_public_directory_profiles() to anon, authenticated, service_role;

-- 4. Host earnings summary ---------------------------------------------------
create or replace function public.get_phone_host_earnings_summary(input_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  week_start date;
  month_start date;
  result jsonb;
begin
  perform phone_internal.assert_phone_access(input_phone);
  if not exists (
    select 1 from public.host_applications where phone = input_phone and status in ('approved', 'inactive')
  ) then
    raise exception 'Earnings are available to Hosts only.' using errcode = '22023';
  end if;
  week_start := today - (extract(isodow from today)::integer - 1);
  month_start := date_trunc('month', today)::date;

  with earnings as (
    select (created_at at time zone 'Asia/Kolkata')::date as day, earnings_paise
    from public.phone_host_earnings_ledger
    where host_phone = input_phone
      and created_at >= (least(month_start, today - 13)::timestamp at time zone 'Asia/Kolkata')
  ),
  calls as (
    select (created_at at time zone 'Asia/Kolkata')::date as day, duration_seconds
    from public.host_call_time_ledger
    where host_phone = input_phone
      and created_at >= ((today - 13)::timestamp at time zone 'Asia/Kolkata')
  ),
  days as (
    select day::date from generate_series(today - 13, today, interval '1 day') as day
  )
  select jsonb_build_object(
    'today_paise', coalesce((select sum(earnings_paise) from earnings where day = today), 0),
    'week_paise', coalesce((select sum(earnings_paise) from earnings where day >= week_start), 0),
    'month_paise', coalesce((select sum(earnings_paise) from earnings where day >= month_start), 0),
    'days', (
      select jsonb_agg(jsonb_build_object(
        'date', days.day,
        'earnings_paise', coalesce((select sum(earnings_paise) from earnings where earnings.day = days.day), 0),
        'calls', (select count(*) from calls where calls.day = days.day),
        'seconds', coalesce((select sum(duration_seconds) from calls where calls.day = days.day), 0)
      ) order by days.day)
      from days
    ),
    'pending_payout_paise', coalesce((
      select sum(amount_paise) from public.phone_host_withdrawals
      where host_phone = input_phone and status in ('pending', 'in_review', 'processing')
    ), 0),
    'latest_withdrawal', (
      select jsonb_build_object('status', status, 'amount_paise', amount_paise,
        'created_at', created_at, 'review_due_at', review_due_at)
      from public.phone_host_withdrawals
      where host_phone = input_phone
      order by created_at desc
      limit 1
    )
  ) into result;
  return result;
end;
$$;

revoke all on function public.get_phone_host_earnings_summary(text) from public, anon, authenticated;
grant execute on function public.get_phone_host_earnings_summary(text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
