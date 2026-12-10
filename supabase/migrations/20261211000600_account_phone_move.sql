-- Moving an account to a new phone number.
-- 1. Fix the phone-change trigger: auth stores phone numbers without "+", so
--    the old check never matched and no phone change could finish. It now
--    works for any account (Host or member) that has an active admin request.
-- 2. admin_move_account_phone: a super admin can move an account to a new
--    number when the person can no longer sign in on the old one. Wallet,
--    calls, messages and earnings follow the account. All old sign-ins end.
begin;

create or replace function public.sync_verified_host_phone_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_number text := '+' || pg_catalog.regexp_replace(coalesce(old.phone, ''), '[^0-9]', '', 'g');
  new_number text := '+' || pg_catalog.regexp_replace(coalesce(new.phone, ''), '[^0-9]', '', 'g');
begin
  if new.phone is not distinct from old.phone or old_number = new_number then
    return new;
  end if;

  -- Nothing to move when the old number never finished signing up.
  if not exists (select 1 from public.phone_identities where phone = old_number) then
    return new;
  end if;

  if new_number !~ '^\+91[0-9]{10}$' or new.phone_confirmed_at is null then
    raise exception 'A verified Indian phone number is required';
  end if;

  perform 1
  from public.admin_host_phone_change_requests request
  where request.host_phone = old_number
    and request.new_phone = new_number
    and request.status = 'pending'
    and request.expires_at > now()
  for update;
  if not found then
    raise exception 'An active admin phone-change request is required';
  end if;

  if exists (select 1 from public.phone_identities where phone = new_number) then
    raise exception 'The new phone number is already linked to an account';
  end if;

  if exists (
    select 1 from public.call_sessions call
    where (call.host_phone = old_number or call.caller_phone = old_number)
      and call.status in ('ringing', 'connected')
  ) then
    raise exception 'The phone number cannot be changed during a call';
  end if;

  update public.phone_identities
  set phone = new_number, updated_at = now()
  where phone = old_number;
  if not found then
    raise exception 'The account could not be moved to the new phone number';
  end if;

  update public.admin_host_phone_change_requests
  set status = 'completed', completed_at = now()
  where host_phone = new_number
    and new_phone = new_number
    and status = 'pending';

  return new;
end;
$$;

revoke all on function public.sync_verified_host_phone_change() from public, anon, authenticated;

create or replace function public.admin_move_account_phone(
  input_phone text,
  input_new_phone text,
  input_reason text,
  input_admin_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_reason text := trim(coalesce(input_reason, ''));
  old_digits text := pg_catalog.regexp_replace(coalesce(input_phone, ''), '[^0-9]', '', 'g');
  new_digits text := pg_catalog.regexp_replace(coalesce(input_new_phone, ''), '[^0-9]', '', 'g');
  account_user_id uuid;
  empty_user_id uuid;
  is_host boolean;
begin
  if input_phone !~ '^\+91[0-9]{10}$' or input_new_phone !~ '^\+91[0-9]{10}$' then
    raise exception 'Enter a valid Indian mobile number' using errcode = '22023';
  end if;
  if input_phone = input_new_phone then
    raise exception 'The new number is the same as the current number' using errcode = '22023';
  end if;
  if char_length(clean_reason) < 5 or char_length(clean_reason) > 500 then
    raise exception 'Write a reason (5 to 500 characters)' using errcode = '22023';
  end if;
  if input_admin_user_id is null then
    raise exception 'Administrator is required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.phone_identities where phone = input_phone) then
    raise exception 'No account uses this phone number' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.phone_identities where phone = input_new_phone) then
    raise exception 'The new number already has an Aasai Talk account. Delete that account first if it is not needed.'
      using errcode = '23505';
  end if;

  select id into account_user_id from auth.users where phone = old_digits;
  if account_user_id is null then
    raise exception 'The sign-in for this account could not be found' using errcode = 'P0002';
  end if;

  -- The person may already have tried to sign in with the new number. That
  -- creates an empty sign-in with no Aasai Talk account; remove it.
  select id into empty_user_id from auth.users where phone = new_digits;
  if empty_user_id is not null then
    delete from auth.users where id = empty_user_id;
  end if;

  is_host := exists (
    select 1 from public.host_applications where phone = input_phone and status = 'approved'
  );

  update public.admin_host_phone_change_requests
  set status = 'cancelled'
  where new_phone = input_new_phone and status = 'pending' and host_phone <> input_phone;

  insert into public.admin_host_phone_change_requests (
    host_phone, new_phone, requested_by, requested_at, expires_at, status, completed_at
  ) values (
    input_phone, input_new_phone, input_admin_user_id, now(), now() + interval '10 minutes', 'pending', null
  )
  on conflict (host_phone) do update
    set new_phone = excluded.new_phone,
        requested_by = excluded.requested_by,
        requested_at = excluded.requested_at,
        expires_at = excluded.expires_at,
        status = 'pending',
        completed_at = null;

  -- The trigger on auth.users moves the account and completes the request.
  update auth.users
  set phone = new_digits,
      phone_confirmed_at = now(),
      phone_change = '',
      phone_change_token = '',
      updated_at = now()
  where id = account_user_id;

  if not exists (select 1 from public.phone_identities where phone = input_new_phone) then
    raise exception 'The account could not be moved';
  end if;

  -- Sign out every device that used the old number.
  delete from auth.refresh_tokens where user_id = account_user_id::text;
  delete from auth.sessions where user_id = account_user_id;
  delete from public.phone_push_tokens where phone = input_new_phone;
  delete from public.phone_web_push_subscriptions where phone = input_new_phone;

  insert into public.admin_audit_logs (
    admin_user_id, action, entity_type, entity_id, before_state, after_state
  ) values (
    input_admin_user_id,
    'account_phone_moved',
    case when is_host then 'host' else 'user' end,
    input_new_phone,
    jsonb_build_object('phone', input_phone),
    jsonb_build_object('phone', input_new_phone, 'reason', clean_reason)
  );

  return jsonb_build_object('ok', true, 'old_phone', input_phone, 'new_phone', input_new_phone, 'is_host', is_host);
end;
$$;

revoke all on function public.admin_move_account_phone(text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_move_account_phone(text, text, text, uuid) to service_role;

commit;
