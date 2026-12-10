-- Phase 1 improvements:
-- 1. app_release_config: the latest Android build and the minimum build the
--    app accepts. The app shows "Update available", or blocks until updated
--    when it is older than the minimum. Admins edit it in the admin portal.
-- 2. Admin refunds: a super admin can give a member back coins spent on a
--    call. Each call can be refunded once, never for more than was spent.
--    The Host's earnings are not changed.
-- 3. Host online alerts: a member can ask to be told when a Host comes
--    online. The server sends at most one alert per Host every 3 hours.
begin;

-- 1. App release info ------------------------------------------------------
create table if not exists public.app_release_config (
  id boolean primary key default true check (id),
  latest_build integer not null default 0 check (latest_build >= 0),
  latest_label text not null default '' check (char_length(latest_label) <= 60),
  minimum_build integer not null default 0 check (minimum_build >= 0),
  download_url text not null
    default 'https://github.com/antonyccspl/aasai-talk-landing/releases/latest/download/aasai-talk.apk'
    check (download_url ~ '^https://'),
  release_notes text not null default '' check (char_length(release_notes) <= 1000),
  updated_at timestamptz not null default now(),
  constraint app_release_minimum_not_above_latest check (minimum_build <= latest_build)
);

alter table public.app_release_config enable row level security;
drop policy if exists app_release_config_public_read on public.app_release_config;
create policy app_release_config_public_read on public.app_release_config
  for select to anon, authenticated using (true);
grant select on public.app_release_config to anon, authenticated;

insert into public.app_release_config (latest_build, latest_label, minimum_build, release_notes)
values (
  18,
  '1.0.0 (build 23)',
  0,
  'Inactive and removed Hosts see their real status. Host status updates on its own.'
)
on conflict (id) do nothing;

-- 2. Admin refunds -----------------------------------------------------------
alter table public.phone_wallet_recharge_ledger
  drop constraint if exists phone_wallet_recharge_ledger_source_check;
alter table public.phone_wallet_recharge_ledger
  add constraint phone_wallet_recharge_ledger_source_check
  check (source = any (array['test'::text, 'gateway'::text, 'admin_refund'::text]));
alter table public.phone_wallet_recharge_ledger
  add column if not exists call_session_id uuid references public.call_sessions(id);

create or replace function public.admin_refund_call(
  input_call_id uuid,
  input_coins numeric,
  input_reason text,
  input_admin_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  call_row public.call_sessions%rowtype;
  spent numeric;
  refunded numeric;
  new_balance numeric;
  clean_reason text := trim(coalesce(input_reason, ''));
begin
  if input_call_id is null or input_admin_user_id is null
     or input_coins is null or input_coins <= 0 or input_coins <> trunc(input_coins) then
    raise exception 'Enter a whole number of coins to refund.' using errcode = '22023';
  end if;
  if char_length(clean_reason) not between 5 and 300 then
    raise exception 'Give a reason for the refund (5 to 300 characters).' using errcode = '22023';
  end if;

  select * into call_row from public.call_sessions where id = input_call_id for update;
  if not found then
    raise exception 'Call not found.' using errcode = 'P0002';
  end if;
  if call_row.status in ('ringing', 'connected') then
    raise exception 'This call is still in progress. Refund it after it ends.' using errcode = '22023';
  end if;

  select coalesce(-sum(delta), 0) into spent
  from (
    select coin_delta as delta from public.phone_call_minute_ledger
      where call_session_id = input_call_id and phone = call_row.caller_phone
    union all
    select coin_delta from public.phone_call_mode_switch_ledger
      where call_session_id = input_call_id and phone = call_row.caller_phone
    union all
    select coin_delta from public.phone_wallet_ledger
      where call_session_id = input_call_id and phone = call_row.caller_phone
  ) charges
  where delta < 0;

  select coalesce(sum(coin_delta), 0) into refunded
  from public.phone_wallet_recharge_ledger
  where call_session_id = input_call_id and source = 'admin_refund';

  if refunded > 0 then
    raise exception 'This call was already refunded (% coins).', refunded using errcode = '23505';
  end if;
  if spent <= 0 then
    raise exception 'No coins were spent on this call, so there is nothing to refund.' using errcode = '22023';
  end if;
  if input_coins > spent then
    raise exception 'You can refund at most % coins for this call.', spent using errcode = '22023';
  end if;

  insert into public.phone_wallet_recharge_ledger (phone, client_order_id, coin_delta, source, call_session_id)
  values (call_row.caller_phone, 'admin_refund_' || input_call_id::text, input_coins, 'admin_refund', input_call_id);

  insert into public.phone_wallets (phone, coins)
  values (call_row.caller_phone, input_coins)
  on conflict (phone) do update
    set coins = public.phone_wallets.coins + excluded.coins, updated_at = now()
  returning coins into new_balance;

  insert into public.admin_audit_logs (
    admin_user_id, action, entity_type, entity_id, before_state, after_state
  ) values (
    input_admin_user_id,
    'call_refunded',
    'call_session',
    input_call_id::text,
    jsonb_build_object('member_phone', call_row.caller_phone, 'coins_spent', spent),
    jsonb_build_object('coins_refunded', input_coins, 'reason', clean_reason, 'new_balance', new_balance)
  );

  return jsonb_build_object('ok', true, 'coins_refunded', input_coins, 'new_balance', new_balance);
end;
$$;

revoke all on function public.admin_refund_call(uuid, numeric, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_refund_call(uuid, numeric, text, uuid) to service_role;

-- 3. Host online alerts ------------------------------------------------------
create table if not exists public.phone_host_online_alerts (
  member_phone text not null references public.phone_identities(phone) on update cascade on delete cascade,
  host_phone text not null references public.phone_identities(phone) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  last_notified_at timestamptz,
  primary key (member_phone, host_phone),
  check (member_phone <> host_phone)
);
create index if not exists phone_host_online_alerts_host_idx
  on public.phone_host_online_alerts (host_phone);
alter table public.phone_host_online_alerts enable row level security;
revoke all on public.phone_host_online_alerts from public, anon, authenticated;

create or replace function public.set_phone_host_online_alert(
  input_phone text,
  input_host_phone text,
  input_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform phone_internal.assert_phone_access(input_phone);
  if coalesce(input_host_phone, '') !~ '^\+[0-9]{8,15}$' or input_enabled is null then
    raise exception 'Invalid Host.' using errcode = '22023';
  end if;
  if not input_enabled then
    delete from public.phone_host_online_alerts
    where member_phone = input_phone and host_phone = input_host_phone;
    return false;
  end if;
  if not exists (
    select 1 from public.host_applications
    where phone = input_host_phone and status = 'approved'
  ) then
    raise exception 'This Host is not available for alerts.' using errcode = '22023';
  end if;
  if (select count(*) from public.phone_host_online_alerts where member_phone = input_phone) >= 50 then
    raise exception 'You can follow up to 50 Hosts. Turn off an alert first.' using errcode = '22023';
  end if;
  insert into public.phone_host_online_alerts (member_phone, host_phone)
  values (input_phone, input_host_phone)
  on conflict do nothing;
  return true;
end;
$$;

create or replace function public.get_phone_host_online_alerts(input_phone text)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform phone_internal.assert_phone_access(input_phone);
  return query
    select host_phone from public.phone_host_online_alerts
    where member_phone = input_phone
    order by created_at desc;
end;
$$;

revoke all on function public.set_phone_host_online_alert(text, text, boolean) from public, anon, authenticated;
grant execute on function public.set_phone_host_online_alert(text, text, boolean) to anon, authenticated;
revoke all on function public.get_phone_host_online_alerts(text) from public, anon, authenticated;
grant execute on function public.get_phone_host_online_alerts(text) to anon, authenticated;

-- Server only: picks the members to alert now that a Host came online and
-- marks them as alerted, so two devices or retries never alert twice.
create or replace function public.claim_host_online_alert_recipients(input_host_phone text)
returns table (member_phone text, host_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  display_name text;
begin
  select coalesce(nullif(trim(application.application_profile ->> 'name'), ''), 'A Host')
  into display_name
  from public.host_applications application
  join public.phone_host_presence presence on presence.host_phone = application.phone
  where application.phone = input_host_phone
    and application.status = 'approved'
    and presence.accepting_calls;
  if display_name is null then
    return;
  end if;

  return query
  with due as (
    update public.phone_host_online_alerts alert
    set last_notified_at = now()
    where alert.host_phone = input_host_phone
      and (alert.last_notified_at is null or alert.last_notified_at < now() - interval '3 hours')
      and not exists (
        select 1 from public.phone_user_blocks block
        where (block.blocker_phone = alert.member_phone and block.blocked_phone = alert.host_phone)
           or (block.blocker_phone = alert.host_phone and block.blocked_phone = alert.member_phone)
      )
    returning alert.member_phone
  )
  select due.member_phone, display_name from due;
end;
$$;

revoke all on function public.claim_host_online_alert_recipients(text) from public, anon, authenticated;
grant execute on function public.claim_host_online_alert_recipients(text) to service_role;

-- Refunds show as "Refund" in the member's wallet history.
CREATE OR REPLACE FUNCTION phone_internal.get_phone_wallet_activity(input_phone text, input_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, title text, coin_delta bigint, category text, status text, created_at timestamp with time zone)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with call_charges as (
    select phone, call_session_id, coin_delta, created_at
    from public.phone_call_minute_ledger

    union all

    select phone, call_session_id, coin_delta, created_at
    from public.phone_call_mode_switch_ledger

    union all

    select phone, call_session_id, coin_delta, created_at
    from public.phone_wallet_ledger
    where coin_delta <> 0
  ),
  call_activity as (
    select
      session.id,
      case session.call_type
        when 'video' then 'Video call'
        else 'Audio call'
      end::text as title,
      sum(charge.coin_delta)::bigint as coin_delta,
      'Calls'::text as category,
      case session.status
        when 'connected' then 'In progress'
        when 'ended' then 'Completed'
        when 'missed' then 'Missed'
        when 'rejected' then 'Declined'
        when 'cancelled' then 'Cancelled'
        else 'Completed'
      end::text as status,
      max(charge.created_at) as created_at
    from public.call_sessions session
    join call_charges charge on charge.call_session_id = session.id
    where charge.phone = input_phone
    group by session.id, session.call_type, session.status
  ),
  activity as (
    select
      recharge.id,
      case
        when recharge.source = 'gateway' then 'Coin purchase'
        when recharge.source = 'admin_refund' then 'Refund'
        else 'Coin recharge'
      end::text as title,
      recharge.coin_delta,
      'Recharges'::text as category,
      'Completed'::text as status,
      recharge.created_at
    from public.phone_wallet_recharge_ledger recharge
    where recharge.phone = input_phone

    union all

    select id, title, coin_delta, category, status, created_at
    from call_activity
  )
  select activity.id, activity.title, activity.coin_delta, activity.category,
    activity.status, activity.created_at
  from activity
  order by activity.created_at desc, activity.id desc
  limit least(greatest(coalesce(input_limit, 50), 1), 100);
$function$;

notify pgrst, 'reload schema';

commit;
