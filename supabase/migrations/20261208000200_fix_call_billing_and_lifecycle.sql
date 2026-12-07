-- Fix call billing, host earnings, stale calls and suspended-account access.
--
-- Fixed pricing (unchanged): audio 20 coins/minute, video 40 coins/minute.
-- Host earnings: 25 paise per coin the caller spends on a call, i.e.
-- Rs 5/audio minute and Rs 10/video minute. phone_host_earnings_ledger is the
-- source of truth for the dashboard and withdrawals.
--
-- 1. Host earnings. The legacy capture_fixed_host_earnings triggers wrote
--    tiered Rs 2-8 rates into phone_host_earnings_ledger and rewrote
--    phone_wallets.earnings_paise as (earnings - coins*100 + rate), while
--    charge_phone_call_minute separately added the fixed rate. A single
--    trigger now records 25 paise per charged coin in the ledger and the
--    wallet cache; the billing functions no longer credit hosts directly.
-- 2. charge_phone_call_minute is prepaid per started minute (minute N may be
--    charged from (N-1)*60 seconds), matching the app and settlement. Its
--    early returns reported remaining_coins = 0 because coins were selected
--    into a phone_wallets row variable.
-- 3. Video upgrades use the fixed rates, check the balance correctly (the
--    same row-variable bug made the check always pass) and bill the upgrade
--    minute as audio + a 20-coin top-up. switch_phone_call_to_video, which
--    let either participant switch to video without consent or charge, is
--    removed from the API.
-- 4. settle_phone_call bills each unbilled minute at the rate that applied to
--    that minute, instead of re-pricing the whole call at the final type.
-- 5. Connected calls whose caller has not been billed for 5 minutes are
--    ended by the existing every-minute cron job and settled for the time
--    covered by the last billed minute.
-- 6. Suspended, inactive or archived phone accounts cannot use the phone RPCs
--    or start calls, and cannot be called. Hanging up is still allowed.

-- ---------------------------------------------------------------------------
-- 1. Host earnings from call charges
-- ---------------------------------------------------------------------------

drop trigger if exists capture_fixed_host_earnings_minute on public.phone_call_minute_ledger;
drop trigger if exists capture_fixed_host_earnings_upgrade on public.phone_call_mode_switch_ledger;
drop function if exists public.capture_fixed_host_earnings();

create or replace function public.record_call_charge_host_earnings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  call_row public.call_sessions;
  earned bigint;
  is_upgrade boolean := tg_table_name = 'phone_call_mode_switch_ledger';
begin
  earned := floor(-new.coin_delta * 25)::bigint;
  if earned <= 0 then
    return new;
  end if;

  select * into call_row from public.call_sessions where id = new.call_session_id;
  if not found then
    return new;
  end if;

  insert into public.phone_host_earnings_ledger(
    host_phone, call_session_id, source_id, source_kind, call_type, earnings_paise
  ) values (
    call_row.host_phone,
    call_row.id,
    new.id,
    case when is_upgrade then 'video_upgrade' else 'minute' end,
    case when is_upgrade then 'video' else call_row.call_type end,
    earned
  )
  on conflict (source_id) do nothing;

  if found then
    insert into public.phone_wallets(phone) values (call_row.host_phone)
    on conflict (phone) do nothing;
    update public.phone_wallets
    set earnings_paise = earnings_paise + earned, updated_at = now()
    where phone = call_row.host_phone;
  end if;

  return new;
end;
$$;

revoke all on function public.record_call_charge_host_earnings()
  from public, anon, authenticated;

create trigger record_call_minute_host_earnings
  after insert on public.phone_call_minute_ledger
  for each row execute function public.record_call_charge_host_earnings();

create trigger record_call_upgrade_host_earnings
  after insert on public.phone_call_mode_switch_ledger
  for each row execute function public.record_call_charge_host_earnings();

-- ---------------------------------------------------------------------------
-- 2. Prepaid per-minute charging
-- ---------------------------------------------------------------------------

create or replace function phone_internal.charge_phone_call_minute(
  input_session_id uuid,
  input_phone text,
  input_minute_number integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  call_row public.call_sessions;
  wallet_coins numeric(12,1);
  coin_cost numeric(12,1);
  existing_cost numeric(12,1);
  started_minute integer;
begin
  if input_minute_number is null or input_minute_number < 1 then
    raise exception 'Invalid call minute';
  end if;

  select * into call_row
  from public.call_sessions
  where id = input_session_id and caller_phone = input_phone
  for update;

  insert into public.phone_wallets(phone) values (input_phone)
  on conflict (phone) do nothing;
  select w.coins into wallet_coins
  from public.phone_wallets w
  where w.phone = input_phone
  for update;

  if call_row.id is null or call_row.status <> 'connected' or call_row.connected_at is null then
    return jsonb_build_object(
      'charged', false, 'call_active', false, 'minute_complete', false,
      'remaining_coins', wallet_coins
    );
  end if;

  -- Minute N starts at (N - 1) * 60 seconds after connection.
  started_minute := floor(extract(epoch from now() - call_row.connected_at) / 60)::integer + 1;
  if input_minute_number > started_minute then
    return jsonb_build_object(
      'charged', false, 'call_active', true, 'minute_complete', false,
      'remaining_coins', wallet_coins
    );
  end if;

  select -ledger.coin_delta into existing_cost
  from public.phone_call_minute_ledger ledger
  where ledger.phone = input_phone
    and ledger.call_session_id = input_session_id
    and ledger.minute_number = input_minute_number;
  if found then
    return jsonb_build_object(
      'charged', true, 'already_charged', true, 'call_active', true,
      'minute_complete', true, 'coins_charged', existing_cost,
      'remaining_coins', wallet_coins
    );
  end if;

  coin_cost := case call_row.call_type when 'video' then 40.0 else 20.0 end;
  if wallet_coins < coin_cost then
    return jsonb_build_object(
      'charged', false, 'call_active', true, 'minute_complete', true,
      'insufficient_balance', true, 'coins_required', coin_cost,
      'remaining_coins', wallet_coins
    );
  end if;

  update public.phone_wallets
  set coins = coins - coin_cost, updated_at = now()
  where phone = input_phone;
  insert into public.phone_call_minute_ledger(
    phone, call_session_id, minute_number, diamonds_charged, coin_delta
  ) values (
    input_phone, input_session_id, input_minute_number, coin_cost / 10, -coin_cost
  );

  return jsonb_build_object(
    'charged', true, 'already_charged', false, 'call_active', true,
    'minute_complete', true, 'coins_charged', coin_cost,
    'remaining_coins', wallet_coins - coin_cost
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Video upgrade at fixed rates
-- ---------------------------------------------------------------------------

create or replace function phone_internal.accept_phone_call_video_upgrade(
  input_session_id uuid,
  input_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  call_row public.call_sessions;
  wallet_coins numeric(12,1);
  current_minute integer;
  minute_billed boolean;
  required_coins numeric(12,1);
begin
  select * into call_row from public.call_sessions
  where id = input_session_id and input_phone in (caller_phone, host_phone)
  for update;
  if not found then
    raise exception 'Call session not found';
  end if;
  if call_row.status <> 'connected' or call_row.call_type <> 'audio'
     or call_row.video_upgrade_requested_by is null then
    raise exception 'There is no pending video upgrade request';
  end if;
  if input_phone = call_row.video_upgrade_requested_by then
    raise exception 'The other participant must accept the video request';
  end if;

  insert into public.phone_wallets(phone) values (call_row.caller_phone)
  on conflict (phone) do nothing;
  select w.coins into wallet_coins
  from public.phone_wallets w
  where w.phone = call_row.caller_phone
  for update;

  -- The current minute becomes a video minute: audio (20) + top-up (20).
  current_minute := floor(extract(epoch from now() - call_row.connected_at) / 60)::integer + 1;
  minute_billed := exists (
    select 1 from public.phone_call_minute_ledger ledger
    where ledger.phone = call_row.caller_phone
      and ledger.call_session_id = input_session_id
      and ledger.minute_number = current_minute
  );
  required_coins := 20.0 + case when minute_billed then 0.0 else 20.0 end;
  if wallet_coins < required_coins then
    raise exception 'Insufficient coins for the video call rate';
  end if;

  update public.phone_wallets
  set coins = coins - required_coins, updated_at = now()
  where phone = call_row.caller_phone;
  if not minute_billed then
    insert into public.phone_call_minute_ledger(
      phone, call_session_id, minute_number, diamonds_charged, coin_delta
    ) values (call_row.caller_phone, input_session_id, current_minute, 2, -20.0);
  end if;
  insert into public.phone_call_mode_switch_ledger(
    phone, call_session_id, from_call_type, to_call_type, diamonds_charged, coin_delta
  ) values (call_row.caller_phone, input_session_id, 'audio', 'video', 2, -20.0);

  update public.call_sessions
  set call_type = 'video', video_upgrade_requested_by = null, video_upgrade_requested_at = null
  where id = input_session_id;

  return jsonb_build_object(
    'call_type', 'video',
    'coins_per_minute', 40,
    'remaining_coins', wallet_coins - required_coins
  );
end;
$$;

drop function if exists public.switch_phone_call_to_video(uuid, text);

-- ---------------------------------------------------------------------------
-- 4. Settlement per minute at the rate that applied to that minute
-- ---------------------------------------------------------------------------

create or replace function phone_internal.settle_phone_call(
  input_session_id uuid,
  input_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  call_row public.call_sessions;
  caller_coins numeric(12,1);
  minutes integer;
  upgrade_at timestamptz;
  upgrade_minute integer;
  started_as_video boolean;
  minute_index integer;
  charge numeric(12,1) := 0.0;
  host_earnings bigint;
begin
  select * into call_row from public.call_sessions
  where id = input_session_id and caller_phone = input_phone
    and status in ('ended', 'missed', 'rejected', 'cancelled')
  for update;
  if not found then
    raise exception 'Call cannot be settled';
  end if;

  if exists (
    select 1 from public.phone_wallet_ledger
    where phone = call_row.caller_phone and call_session_id = input_session_id
  ) then
    return jsonb_build_object(
      'coins_charged', 0, 'host_earnings_paise', 0,
      'duration_seconds', call_row.duration_seconds, 'already_settled', true
    );
  end if;

  minutes := case when call_row.duration_seconds > 0
    then ceil(call_row.duration_seconds::numeric / 60)::integer else 0 end;

  select min(created_at) into upgrade_at
  from public.phone_call_mode_switch_ledger
  where call_session_id = input_session_id and to_call_type = 'video';
  upgrade_minute := case
    when upgrade_at is null or call_row.connected_at is null then null
    else floor(extract(epoch from upgrade_at - call_row.connected_at) / 60)::integer + 1
  end;
  started_as_video := call_row.call_type = 'video' and upgrade_at is null;

  for minute_index in 1..minutes loop
    if not exists (
      select 1 from public.phone_call_minute_ledger ledger
      where ledger.phone = call_row.caller_phone
        and ledger.call_session_id = input_session_id
        and ledger.minute_number = minute_index
    ) then
      charge := charge + case
        when started_as_video or (upgrade_minute is not null and minute_index >= upgrade_minute)
          then 40.0
        else 20.0
      end;
    end if;
  end loop;

  insert into public.phone_wallets(phone)
  values (call_row.caller_phone), (call_row.host_phone)
  on conflict (phone) do nothing;
  select w.coins into caller_coins from public.phone_wallets w
  where w.phone = call_row.caller_phone for update;

  charge := least(charge, greatest(0.0, caller_coins));
  host_earnings := floor(charge * 25)::bigint;

  if charge > 0 then
    update public.phone_wallets
    set coins = coins - charge, updated_at = now()
    where phone = call_row.caller_phone;
    update public.phone_wallets
    set earnings_paise = earnings_paise + host_earnings, updated_at = now()
    where phone = call_row.host_phone;
  end if;

  -- record_settlement_host_earnings copies the host row into the earnings ledger.
  insert into public.phone_wallet_ledger(phone, call_session_id, coin_delta)
  values (call_row.caller_phone, input_session_id, -charge);
  insert into public.phone_wallet_ledger(phone, call_session_id, earnings_delta_paise)
  values (call_row.host_phone, input_session_id, host_earnings);

  return jsonb_build_object(
    'coins_charged', charge, 'host_earnings_paise', host_earnings,
    'duration_seconds', call_row.duration_seconds,
    'coins_per_minute', case call_row.call_type when 'video' then 40 else 20 end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. End connected calls whose caller stopped being billed
-- ---------------------------------------------------------------------------

create or replace function public.expire_host_presence()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  stale record;
begin
  update public.call_sessions
  set status = 'missed', ended_at = now(), duration_seconds = 0
  where status = 'ringing'
    and (
      created_at <= now() - interval '60 seconds'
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
$$;

revoke all on function public.expire_host_presence() from public, anon, authenticated;
grant execute on function public.expire_host_presence() to service_role;

-- ---------------------------------------------------------------------------
-- 6. Inactive accounts cannot use phone RPCs, start calls or be called
-- ---------------------------------------------------------------------------

create or replace function phone_internal.assert_phone_access(input_phone text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then
    return;
  end if;
  if input_phone is null
     or pg_catalog.regexp_replace(input_phone, '[^0-9]', '', 'g') = ''
     or not public.phone_auth_matches(input_phone) then
    raise exception 'Phone identity must match the verified session'
      using errcode = '42501';
  end if;
  if exists (
    select 1 from public.phone_user_admin_status account
    where account.phone = input_phone and account.status <> 'active'
  ) then
    raise exception 'This account is not active' using errcode = '42501';
  end if;
end;
$$;

create or replace function phone_internal.assert_phone_active(input_phone text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and exists (
    select 1 from public.phone_user_admin_status account
    where account.phone = input_phone and account.status <> 'active'
  ) then
    raise exception 'This account is unavailable' using errcode = '42501';
  end if;
end;
$$;

create or replace function phone_internal.assert_session_phone_active()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform phone_internal.assert_phone_active(
    '+' || pg_catalog.regexp_replace(coalesce(auth.jwt() ->> 'phone', ''), '[^0-9]', '', 'g')
  );
end;
$$;

revoke all on function phone_internal.assert_phone_active(text)
  from public, anon, authenticated;
revoke all on function phone_internal.assert_session_phone_active()
  from public, anon, authenticated;

alter function public.start_phone_call(text, text, text) set schema phone_internal;
revoke all on function phone_internal.start_phone_call(text, text, text)
  from public, anon, authenticated;

create function public.start_phone_call(
  input_caller_phone text,
  input_host_phone text,
  input_call_type text
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select phone_internal.assert_phone_access(input_caller_phone);
  select phone_internal.assert_phone_active(input_host_phone);
  select phone_internal.start_phone_call(input_caller_phone, input_host_phone, input_call_type);
$$;

revoke all on function public.start_phone_call(text, text, text) from public, anon;
grant execute on function public.start_phone_call(text, text, text)
  to authenticated, service_role;

alter function public.start_host_member_call(text, text) set schema phone_internal;
revoke all on function phone_internal.start_host_member_call(text, text)
  from public, anon, authenticated;

create function public.start_host_member_call(
  input_member_phone text,
  input_call_type text
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select phone_internal.assert_session_phone_active();
  select phone_internal.assert_phone_active(input_member_phone);
  select phone_internal.start_host_member_call(input_member_phone, input_call_type);
$$;

revoke all on function public.start_host_member_call(text, text) from public, anon;
grant execute on function public.start_host_member_call(text, text)
  to authenticated, service_role;

notify pgrst, 'reload schema';
