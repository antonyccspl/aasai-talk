-- Completes an approved account-deletion request (admin portal "Complete
-- deletion"). In one transaction it locks the account and removes personal
-- data and in-app content. Payment, wallet, earnings, call, support and safety
-- records are kept, as the privacy policy allows for legal, accounting and
-- fraud-prevention purposes. Storage files and the Supabase Auth login are
-- removed afterwards by the admin-portal edge function.
--
-- Only the service role (the admin-portal function) may call this.

create or replace function public.admin_complete_phone_account_deletion(input_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  phone_digits text;
  request_status text;
  auth_user_ids uuid[];
  messages_deleted integer;
begin
  if input_phone is null or input_phone !~ '^\+91[0-9]{10}$' then
    raise exception 'Invalid phone number';
  end if;
  phone_digits := substr(input_phone, 2);

  select status into request_status
  from public.phone_account_deletion_requests
  where phone = input_phone
  for update;
  if request_status is null then
    raise exception 'No account-deletion request was found for this number.';
  end if;
  if request_status not in ('processing', 'completed') then
    raise exception 'Start the review before completing the deletion.';
  end if;

  if exists (
    select 1 from public.call_sessions
    where (caller_phone = input_phone or host_phone = input_phone)
      and status in ('ringing', 'connected')
  ) then
    raise exception 'This member is on a call. Try again when the call has ended.';
  end if;
  if exists (
    select 1 from public.phone_host_withdrawals
    where host_phone = input_phone
      and status in ('pending', 'in_review', 'processing')
  ) then
    raise exception 'This host has a withdrawal in progress. Complete or reject it first.';
  end if;

  -- Lock the account: every app action checks this status.
  insert into public.phone_user_admin_status (phone, status, reason, updated_at, archived_at)
  values (input_phone, 'archived', 'Account deleted at the member''s request.', now(), now())
  on conflict (phone) do update
    set status = 'archived',
        reason = excluded.reason,
        updated_at = now(),
        archived_at = now();

  -- Profile: keep the row (records refer to it) but remove personal details.
  update public.phone_profiles
  set display_name = 'Deleted user',
      username = null,
      bio = '',
      city = '',
      languages = '{}',
      interests = '{}',
      avatar_url = null,
      date_of_birth = date '1900-01-01',
      updated_at = now()
  where phone = input_phone;

  update public.phone_identities
  set profile = null,
      updated_at = now()
  where phone = input_phone;

  -- Host application: remove the profile, photos and ID document paths.
  update public.host_applications
  set status = 'archived',
      archived_at = coalesce(archived_at, now()),
      application_profile = '{}'::jsonb,
      aadhaar_path = null,
      pan_path = null
  where phone = input_phone;

  -- Bank / UPI details (no withdrawal is in progress, checked above).
  delete from public.phone_host_payout_accounts where host_phone = input_phone;

  -- In-app content and device data.
  delete from public.phone_messages
  where sender_phone = input_phone or recipient_phone = input_phone;
  get diagnostics messages_deleted = row_count;
  delete from public.phone_content_moderation_items where owner_phone = input_phone;
  delete from public.phone_push_tokens where phone = input_phone;
  delete from public.phone_web_push_subscriptions where phone = input_phone;
  delete from public.phone_notification_preferences where phone = input_phone;
  delete from public.phone_user_presence where phone = input_phone;
  delete from public.phone_host_presence where host_phone = input_phone;
  delete from public.phone_dismissed_announcements where host_phone = input_phone;
  delete from public.phone_user_blocks
  where blocker_phone = input_phone or blocked_phone = input_phone;

  select coalesce(array_agg(id), '{}') into auth_user_ids
  from auth.users
  where phone = phone_digits;

  return jsonb_build_object(
    'auth_user_ids', to_jsonb(auth_user_ids),
    'storage_folder', phone_digits,
    'messages_deleted', messages_deleted
  );
end;
$$;

revoke all on function public.admin_complete_phone_account_deletion(text) from public;
revoke all on function public.admin_complete_phone_account_deletion(text) from anon, authenticated;
grant execute on function public.admin_complete_phone_account_deletion(text) to service_role;
