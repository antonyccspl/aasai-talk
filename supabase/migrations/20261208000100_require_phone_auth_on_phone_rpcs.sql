-- Require the verified Supabase phone session on every phone-keyed RPC.
--
-- Before this migration, the functions listed below were SECURITY DEFINER,
-- executable by anon/authenticated, and trusted the phone number passed in.
-- Anyone holding the publishable key could read another user's messages,
-- wallet, call history or earnings, send paid messages from another user's
-- wallet, or trigger billing on another user's calls.
--
-- Fix: each original function is moved, unchanged, into the private
-- phone_internal schema (not exposed through the Data API, no grants to
-- anon/authenticated). A wrapper with the identical name, arguments, defaults
-- and return type is created in public. The wrapper asserts access, then
-- delegates. Installed app builds keep calling the same RPC names.
--
-- Access rules enforced by the wrappers:
--   * 'phone'   - the named phone argument must equal the JWT phone.
--   * 'session' - the JWT phone must be a participant of the call session.
--                 Used for settle_phone_call, which update_phone_call invokes
--                 with the caller's phone even when the host ends the call.
-- service_role requests and direct database sessions (cron, SQL editor), which
-- carry no anon/authenticated role, are not restricted.
--
-- Revert: for each function, drop the public wrapper and
--   alter function phone_internal.<name>(<args>) set schema public;
-- then restore the previous grants.

create schema if not exists phone_internal;
revoke all on schema phone_internal from public, anon, authenticated;

create or replace function phone_internal.assert_phone_access(input_phone text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated')
     and (
       input_phone is null
       or pg_catalog.regexp_replace(input_phone, '[^0-9]', '', 'g') = ''
       or not public.phone_auth_matches(input_phone)
     ) then
    raise exception 'Phone identity must match the verified session'
      using errcode = '42501';
  end if;
end;
$$;

create or replace function phone_internal.assert_call_participant(input_session_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated')
     and not exists (
       select 1
       from public.call_sessions call
       where call.id = input_session_id
         and (
           public.phone_auth_matches(call.caller_phone)
           or public.phone_auth_matches(call.host_phone)
         )
     ) then
    raise exception 'Only a participant can access this call'
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function phone_internal.assert_phone_access(text)
  from public, anon, authenticated;
revoke all on function phone_internal.assert_call_participant(uuid)
  from public, anon, authenticated;

do $migration$
declare
  target record;
  fn record;
  overloads integer;
  guard_position integer;
  call_args text;
  guard_sql text;
  body_sql text;
begin
  for target in
    select * from (values
      ('accept_phone_call_video_upgrade',          'phone',   'input_phone'),
      ('charge_phone_call_minute',                 'phone',   'input_phone'),
      ('clear_phone_notifications',                'phone',   'input_phone'),
      ('clear_stale_phone_calls',                  'phone',   'input_phone'),
      ('get_host_daily_call_summary',              'phone',   'input_phone'),
      ('get_host_daily_call_time',                 'phone',   'input_phone'),
      ('get_phone_call_history',                   'phone',   'input_phone'),
      ('get_phone_call_notifications',             'phone',   'input_phone'),
      ('get_phone_call_state',                     'phone',   'input_phone'),
      ('get_phone_call_status',                    'phone',   'input_phone'),
      ('get_phone_call_summary',                   'phone',   'input_phone'),
      ('get_phone_conversations',                  'phone',   'input_phone'),
      ('get_phone_dismissed_announcement_ids',     'phone',   'input_phone'),
      ('get_phone_host_application_status',        'phone',   'input_phone'),
      ('get_phone_host_dashboard',                 'phone',   'input_phone'),
      ('get_phone_host_earnings',                  'phone',   'input_phone'),
      ('get_phone_host_payout_notifications',      'phone',   'input_phone'),
      ('get_phone_identity_profile',               'phone',   'input_phone'),
      ('get_phone_message_notifications',          'phone',   'input_phone'),
      ('get_phone_messages',                       'phone',   'input_phone'),
      ('get_phone_notification_unread_count',      'phone',   'input_phone'),
      ('get_phone_unread_message_count',           'phone',   'input_phone'),
      ('get_phone_wallet_activity',                'phone',   'input_phone'),
      ('get_phone_wallet_balance',                 'phone',   'input_phone'),
      ('mark_phone_call_notification_read',        'phone',   'input_phone'),
      ('mark_phone_conversation_read',             'phone',   'input_phone'),
      ('mark_phone_host_payout_notification_read', 'phone',   'input_phone'),
      ('request_phone_call_video_upgrade',         'phone',   'input_phone'),
      ('send_phone_message',                       'phone',   'input_sender_phone'),
      ('switch_phone_call_to_video',               'phone',   'input_phone'),
      ('settle_phone_call',                        'session', 'input_session_id')
    ) as t(name, mode, guard_arg)
  loop
    select count(*) into overloads
    from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = target.name;
    if overloads <> 1 then
      raise exception 'Expected exactly one public.% function, found %',
        target.name, overloads;
    end if;

    select
      p.oid,
      p.pronargs,
      p.proretset,
      p.proargnames,
      pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_args,
      pg_catalog.pg_get_function_arguments(p.oid) as full_args,
      pg_catalog.pg_get_function_result(p.oid) as result_type
    into fn
    from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = target.name;

    guard_position := pg_catalog.array_position(fn.proargnames, target.guard_arg);
    if guard_position is null or guard_position > fn.pronargs then
      raise exception 'public.% has no input argument %',
        target.name, target.guard_arg;
    end if;

    select pg_catalog.string_agg('$' || i, ', ' order by i)
    into call_args
    from pg_catalog.generate_series(1, fn.pronargs) as i;

    guard_sql := case target.mode
      when 'phone' then
        format('select phone_internal.assert_phone_access($%s);', guard_position)
      else
        format('select phone_internal.assert_call_participant($%s);', guard_position)
    end;
    body_sql := case
      when fn.proretset then
        format('select * from phone_internal.%I(%s);', target.name, call_args)
      else
        format('select phone_internal.%I(%s);', target.name, call_args)
    end;

    execute format('alter function public.%I(%s) set schema phone_internal',
      target.name, fn.identity_args);
    execute format('revoke all on function phone_internal.%I(%s) from public, anon, authenticated',
      target.name, fn.identity_args);

    execute format(
      'create function public.%I(%s) returns %s language sql volatile '
      'security definer set search_path = %L as %L',
      target.name, fn.full_args, fn.result_type, '',
      guard_sql || E'\n' || body_sql
    );
    execute format('revoke all on function public.%I(%s) from public, anon',
      target.name, fn.identity_args);
    execute format('grant execute on function public.%I(%s) to authenticated, service_role',
      target.name, fn.identity_args);
  end loop;
end;
$migration$;

notify pgrst, 'reload schema';
