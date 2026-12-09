-- Busy/online checks run on every directory, dashboard and call-start
-- request. They look for a person's *live* call (ringing or connected), but
-- the existing indexes cover the whole call history, which keeps growing.
-- These partial indexes hold only live calls, so they stay tiny and fast no
-- matter how many calls have been made.
create index if not exists call_sessions_live_caller_idx
  on public.call_sessions (caller_phone)
  where status in ('ringing', 'connected');

create index if not exists call_sessions_live_host_idx
  on public.call_sessions (host_phone)
  where status in ('ringing', 'connected');

create index if not exists call_sessions_live_status_created_idx
  on public.call_sessions (status, created_at)
  where status in ('ringing', 'connected');

-- Admin portal "App health" reads diagnostics by kind and time.
create index if not exists app_diagnostic_events_kind_created_idx
  on public.app_diagnostic_events (kind, created_at desc);

-- Screens that hit an error now show "Try again" instead of closing the
-- app, and report the error here so it appears in the admin portal.
alter table public.app_diagnostic_events
  drop constraint if exists app_diagnostic_events_kind_check;
alter table public.app_diagnostic_events
  add constraint app_diagnostic_events_kind_check
  check (kind in ('crash', 'push_failure', 'screen_error'));

-- Rate limit lookups for one phone's recent reports.
create index if not exists app_diagnostic_events_phone_created_idx
  on public.app_diagnostic_events (phone, created_at desc);
