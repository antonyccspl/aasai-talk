begin;

create or replace function public.expire_host_presence()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.call_sessions
  set status = 'missed', ended_at = now(), duration_seconds = 0
  where status = 'ringing'
    and (
      created_at <= now() - interval '60 seconds'
      or not public.phone_host_is_online(host_phone)
    );
end;
$$;

revoke all on function public.expire_host_presence() from public, anon, authenticated;
grant execute on function public.expire_host_presence() to service_role;

drop function public.expire_stale_phone_calls();

create or replace function public.phone_host_is_online(input_host_phone text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.phone_host_presence presence
    where presence.host_phone = input_host_phone
      and presence.accepting_calls
  )
  and not exists (
    select 1
    from public.call_sessions call
    where call.host_phone = input_host_phone
      and call.status = 'connected'
      and not public.phone_call_has_recent_presence(
        call.caller_phone,
        call.host_phone
      )
  );
$$;

revoke all on function public.phone_host_is_online(text)
  from public, anon, authenticated;
grant execute on function public.phone_host_is_online(text)
  to service_role;

notify pgrst, 'reload schema';

commit;
