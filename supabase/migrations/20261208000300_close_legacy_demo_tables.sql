-- Close public read access to the legacy demo tables calls, messages and
-- transactions. They predate the phone-keyed schema (call_sessions,
-- phone_messages, phone_wallet_* ledgers), are not read by the app or any
-- Edge Function, and were readable by anyone through `using (true)` policies.
-- The tables and their rows are kept; only API access is removed.

drop policy if exists public_calls on public.calls;
drop policy if exists public_messages on public.messages;
drop policy if exists public_transactions on public.transactions;

revoke all on table public.calls, public.messages, public.transactions
  from anon, authenticated;
