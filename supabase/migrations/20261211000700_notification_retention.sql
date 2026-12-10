-- Daily clean-up of old notification data (decided: 90 days).
-- Deletes only notification records that have been read or are no longer
-- needed. Calls, chats, wallet, payments and payouts are never deleted here.
begin;

create or replace function public.run_notification_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cutoff timestamptz := now() - interval '90 days';
  payout_notes integer;
  dismissed integer;
  deliveries integer;
  diagnostic_rows integer;
begin
  -- Payout notices the Host has read or cleared (the payout itself stays).
  delete from public.phone_host_payout_notifications
  where coalesce(dismissed_at, read_at) < cutoff;
  get diagnostics payout_notes = row_count;

  -- "Already dismissed" markers for announcements that are switched off.
  delete from public.phone_dismissed_announcements d
  using public.announcements a
  where a.id = d.announcement_id
    and not a.is_active
    and d.dismissed_at < cutoff;
  get diagnostics dismissed = row_count;

  -- Push send log, used only to avoid sending the same alert twice.
  delete from public.phone_push_deliveries where sent_at < cutoff;
  get diagnostics deliveries = row_count;

  delete from public.app_diagnostic_events where created_at < cutoff;
  get diagnostics diagnostic_rows = row_count;

  return jsonb_build_object(
    'payout_notifications', payout_notes,
    'dismissed_announcements', dismissed,
    'push_deliveries', deliveries,
    'diagnostic_events', diagnostic_rows
  );
end;
$$;

revoke all on function public.run_notification_retention() from public, anon, authenticated;
grant execute on function public.run_notification_retention() to service_role;

-- 21:30 UTC = 03:00 India time, every day.
select cron.unschedule(jobid) from cron.job where jobname = 'notification-retention';
select cron.schedule('notification-retention', '30 21 * * *', 'select public.run_notification_retention()');

commit;
