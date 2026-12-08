-- Resync phone_wallets.earnings_paise (a legacy cache) with the source of
-- truth: phone_host_earnings_ledger minus withdrawals that are reserved or paid.
--
-- Before 20261208000200 the capture_fixed_host_earnings triggers rewrote the
-- cache as (earnings - coins*100 + rate) on every billed minute, while the
-- billing function had only added the fixed rate, so the cache drifted below
-- the real balance. That trigger is gone; this repairs the leftover drift.
-- Nothing reads the cache for display or payouts (the dashboard and
-- withdrawals use the ledger), so no host balance changes.

begin;

update public.phone_wallets wallet
set earnings_paise = balance.available_paise,
    updated_at = now()
from (
  select
    w.phone,
    greatest(0,
      coalesce((
        select sum(e.earnings_paise) from public.phone_host_earnings_ledger e
        where e.host_phone = w.phone
      ), 0)
      - coalesce((
        select sum(d.amount_paise) from public.phone_host_withdrawals d
        where d.host_phone = w.phone
          and d.status in ('pending', 'in_review', 'processing', 'completed')
      ), 0)
    ) as available_paise
  from public.phone_wallets w
  where exists (select 1 from public.phone_host_earnings_ledger e where e.host_phone = w.phone)
     or exists (select 1 from public.phone_host_withdrawals d where d.host_phone = w.phone)
) balance
where wallet.phone = balance.phone
  and wallet.earnings_paise is distinct from balance.available_paise;

commit;
