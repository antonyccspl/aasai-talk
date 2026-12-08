-- One-time back-pay: calls settled before 20261208000200 paid hosts the old
-- tiered rates. Hosts are owed 25 paise per coin the caller spent on the call
-- (Rs 5 per audio minute, Rs 10 per video minute). Credit the difference for
-- each underpaid call as an "adjustment" earnings entry linked to that call,
-- and add it to the host's wallet earnings.
--
-- Idempotent: each credit uses a fixed source_id per call, so running this
-- again adds nothing. At the time of writing: 24 calls, 6 hosts, Rs 235.

begin;

alter table public.phone_host_earnings_ledger
  drop constraint if exists phone_host_earnings_ledger_source_kind_check;
alter table public.phone_host_earnings_ledger
  add constraint phone_host_earnings_ledger_source_kind_check
  check (source_kind in ('minute', 'video_upgrade', 'settlement', 'adjustment'));

with calls as (
  select
    cs.id,
    cs.host_phone,
    cs.call_type,
    (
      (select -coalesce(sum(coin_delta), 0) from public.phone_call_minute_ledger m
        where m.call_session_id = cs.id)
      + (select -coalesce(sum(coin_delta), 0) from public.phone_call_mode_switch_ledger m
        where m.call_session_id = cs.id)
      + (select -coalesce(sum(coin_delta), 0) from public.phone_wallet_ledger w
        where w.call_session_id = cs.id and w.phone = cs.caller_phone)
    ) * 25 as due_paise,
    (select coalesce(sum(earnings_paise), 0) from public.phone_host_earnings_ledger e
      where e.call_session_id = cs.id) as paid_paise
  from public.call_sessions cs
  where cs.duration_seconds > 0
),
credited as (
  insert into public.phone_host_earnings_ledger (
    host_phone, call_session_id, source_id, source_kind, call_type, earnings_paise
  )
  select
    host_phone,
    id,
    md5('host-backpay-2026-12-08:' || id::text)::uuid,
    'adjustment',
    call_type,
    floor(due_paise - paid_paise)::bigint
  from calls
  where floor(due_paise - paid_paise) > 0
  on conflict (source_id) do nothing
  returning host_phone, earnings_paise
),
per_host as (
  select host_phone, sum(earnings_paise) as paise
  from credited
  group by host_phone
)
update public.phone_wallets wallet
set earnings_paise = wallet.earnings_paise + per_host.paise,
    updated_at = now()
from per_host
where wallet.phone = per_host.host_phone;

commit;
