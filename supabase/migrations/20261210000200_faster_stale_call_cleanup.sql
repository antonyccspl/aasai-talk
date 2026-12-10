-- A call whose app stopped charging (phone crashed, app closed, network
-- gone) used to stay 'connected' for 5 minutes, keeping the Host busy and
-- shown as in a call. Charges arrive every 60 seconds, so 3 minutes without
-- one is a safe sign the call is no longer running.
begin;

CREATE OR REPLACE FUNCTION public.expire_host_presence()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  stale record;
begin
  update public.call_sessions
  set status = 'missed', ended_at = now(), duration_seconds = 0
  where status = 'ringing'
    and (
      created_at <= now() - interval '75 seconds'
      or not public.phone_host_is_online(host_phone)
    );

  -- The caller's app charges every started minute while a call is live.
  -- No charge for 3 minutes (charges arrive every 60 seconds) means the call is no longer running on the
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
    if stale.last_billed_at < now() - interval '3 minutes' then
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
$function$;

commit;
