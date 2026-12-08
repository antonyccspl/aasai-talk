-- Calls failed with "permission denied for table call_sessions".
--
-- call_sessions_initiator_participant is a deferred constraint trigger, so it
-- runs at COMMIT - after the security-definer RPC that inserted the call has
-- returned. At that point the trigger runs as the app user (authenticated),
-- which has no access to call_sessions, so every new call was rejected.
--
-- Run the check with the owner's rights, like the other call functions.
create or replace function public.enforce_call_session_initiator()
returns trigger
language plpgsql
security definer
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

revoke all on function public.enforce_call_session_initiator() from public, anon, authenticated;
