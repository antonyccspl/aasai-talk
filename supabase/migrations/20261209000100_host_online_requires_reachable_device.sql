-- Hosts showed as "Available" just because their "accepting calls" switch was
-- on, even when nothing could deliver a call to them (app closed and no device
-- registered for call alerts). Callers were sent to those Hosts and saw
-- "This Host is unreachable".
--
-- A Host is now online only when they accept calls AND can actually be
-- reached: the app is open (heartbeat in the last 2 minutes - it beats every
-- 30 seconds), or a device that can ring with the app closed is registered
-- (Android Pushy, iOS Expo, or a browser push subscription). This matches the
-- devices the push-notifications function sends incoming-call alerts to.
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
      and (
        presence.last_seen_at > now() - interval '2 minutes'
        or exists (
          select 1
          from public.phone_push_tokens device
          where device.phone = input_host_phone
            and (
              (device.platform = 'android' and device.provider = 'pushy')
              or (device.platform = 'ios' and device.provider = 'expo')
            )
        )
        or exists (
          select 1
          from public.phone_web_push_subscriptions subscription
          where subscription.phone = input_host_phone
        )
      )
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
