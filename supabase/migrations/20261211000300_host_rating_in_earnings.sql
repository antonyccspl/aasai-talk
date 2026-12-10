-- Hosts see their own average rating (from the last 180 days) on their
-- earnings card. They never see who rated them or individual ratings.
begin;

create or replace function public.get_phone_host_rating(input_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  stats record;
begin
  perform phone_internal.assert_phone_access(input_phone);
  select * into stats from public.phone_host_rating_stats(input_phone);
  return jsonb_build_object(
    'rating_avg', case when coalesce(stats.rating_count, 0) >= 5 then stats.rating_avg end,
    'rating_count', coalesce(stats.rating_count, 0)
  );
end;
$$;

revoke all on function public.get_phone_host_rating(text) from public, anon, authenticated;
grant execute on function public.get_phone_host_rating(text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
