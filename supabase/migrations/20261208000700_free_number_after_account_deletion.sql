-- Let a deleted member's mobile number sign up again as a brand-new account.
--
-- On "Complete deletion" every kept record (wallet, coin and earnings
-- history, calls, payments, withdrawals, support, safety) is moved from the
-- real number to an archive ID of the form +910XXXXXXXXX. Indian mobile
-- numbers never start with 0, so an archive ID can never collide with a real
-- sign-up. The real number is then completely free: a new sign-up gets a new
-- identity with no coins, earnings or history from the deleted account.

begin;

-- The only phone link that did not follow a number change.
alter table public.call_sessions
  drop constraint if exists call_sessions_initiator_phone_fkey;
alter table public.call_sessions
  add constraint call_sessions_initiator_phone_fkey
  foreign key (initiator_phone) references public.phone_identities(phone) on update cascade;

-- "Initiator is the caller or the host" was a row CHECK. A number change
-- cascades into caller_phone, host_phone and initiator_phone one column at a
-- time, so the CHECK failed half-way. Enforce the same rule at commit instead.
alter table public.call_sessions
  drop constraint if exists call_sessions_initiator_participant_check;

create or replace function public.enforce_call_session_initiator()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_row public.call_sessions;
begin
  -- Check the row as it is at commit, not as it was mid-cascade.
  select * into current_row from public.call_sessions where id = new.id;
  if not found then
    return null;
  end if;
  if current_row.initiator_phone is distinct from current_row.caller_phone
     and current_row.initiator_phone is distinct from current_row.host_phone then
    raise exception 'The call initiator must be the caller or the host.'
      using errcode = '23514';
  end if;
  return null;
end;
$$;

drop trigger if exists call_sessions_initiator_participant on public.call_sessions;
create constraint trigger call_sessions_initiator_participant
  after insert or update of initiator_phone, caller_phone, host_phone on public.call_sessions
  deferrable initially deferred
  for each row execute function public.enforce_call_session_initiator();

create sequence if not exists public.deleted_account_archive_seq;
revoke all on sequence public.deleted_account_archive_seq from public, anon, authenticated;

alter table public.phone_account_deletion_requests
  add column if not exists original_phone text,
  add column if not exists archived_at timestamptz;

create or replace function public.admin_complete_phone_account_deletion(input_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_row public.phone_account_deletion_requests;
  original text;
  archive text;
  cutoff timestamptz;
  auth_user_ids uuid[];
  messages_deleted integer := 0;
begin
  if input_phone is null or input_phone !~ '^\+91[0-9]{10}$' then
    raise exception 'Invalid phone number';
  end if;

  select * into request_row
  from public.phone_account_deletion_requests
  where phone = input_phone
  for update;
  if not found then
    raise exception 'No account-deletion request was found for this number.';
  end if;
  if request_row.status <> 'processing' then
    raise exception 'Start the review before completing the deletion.';
  end if;

  if request_row.archived_at is not null then
    -- A re-run after a failed file/login cleanup: the data step already ran.
    original := request_row.original_phone;
    archive := input_phone;
    cutoff := request_row.archived_at;
  else
    original := input_phone;
    cutoff := now();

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

    -- Lock the archived account (moves with the number below).
    insert into public.phone_user_admin_status (phone, status, reason, updated_at, archived_at)
    values (input_phone, 'archived', 'Account deleted at the member''s request.', now(), now())
    on conflict (phone) do update
      set status = 'archived',
          reason = excluded.reason,
          updated_at = now(),
          archived_at = now();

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
    set profile = null, updated_at = now()
    where phone = input_phone;

    update public.host_applications
    set status = 'archived',
        archived_at = coalesce(archived_at, now()),
        application_profile = '{}'::jsonb,
        aadhaar_path = null,
        pan_path = null
    where phone = input_phone;

    delete from public.phone_host_payout_accounts where host_phone = input_phone;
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

    -- Pick an unused archive ID and move every kept record to it.
    loop
      archive := '+910' || lpad(nextval('public.deleted_account_archive_seq')::text, 9, '0');
      exit when not exists (select 1 from public.phone_identities where phone = archive);
    end loop;

    update public.phone_account_deletion_requests
    set original_phone = input_phone, archived_at = cutoff
    where phone = input_phone;

    -- Every phone foreign key cascades on update, so this moves all records.
    update public.phone_identities set phone = archive where phone = input_phone;

    update public.safety_reports
    set reported_user_id = 'phone_' || substr(archive, 2)
    where reported_user_id = 'phone_' || substr(input_phone, 2);
  end if;

  -- Logins created before the deletion (a fresh sign-up afterwards is kept).
  select coalesce(array_agg(id), '{}') into auth_user_ids
  from auth.users
  where phone = substr(original, 2)
    and created_at <= cutoff;

  return jsonb_build_object(
    'archive_phone', archive,
    'storage_folder', substr(original, 2),
    'cutoff', cutoff,
    'auth_user_ids', to_jsonb(auth_user_ids),
    'messages_deleted', messages_deleted
  );
end;
$$;

revoke all on function public.admin_complete_phone_account_deletion(text) from public;
revoke all on function public.admin_complete_phone_account_deletion(text) from anon, authenticated;
grant execute on function public.admin_complete_phone_account_deletion(text) to service_role;

commit;
