-- One-time fix: some approved Hosts edited their profile before Explore was
-- kept in step with it (20261210000400), so Explore still shows their older
-- name, bio or interests. Copy the Host's own profile into the copy Explore
-- reads. The old values are kept in a private backup table.
begin;

create table if not exists public.host_application_profile_backfill_backup (
  phone text not null,
  old_name text,
  old_bio text,
  old_interests jsonb,
  backed_up_at timestamptz not null default now()
);
alter table public.host_application_profile_backfill_backup enable row level security;
revoke all on public.host_application_profile_backfill_backup from anon, authenticated;

with mismatched as (
  select ha.id, ha.phone, ha.application_profile, p.display_name, p.bio, p.interests
  from public.host_applications ha
  join public.phone_profiles p on p.phone = ha.phone
  where ha.status = 'approved'
    and nullif(trim(p.display_name), '') is not null
    and (
      trim(coalesce(ha.application_profile ->> 'name', '')) is distinct from trim(p.display_name)
      or trim(coalesce(ha.application_profile ->> 'bio', '')) is distinct from trim(coalesce(p.bio, ''))
      or coalesce(ha.application_profile -> 'interests', '[]'::jsonb)
           is distinct from to_jsonb(coalesce(p.interests, '{}'::text[]))
    )
), saved as (
  insert into public.host_application_profile_backfill_backup (phone, old_name, old_bio, old_interests)
  select phone, application_profile ->> 'name', application_profile ->> 'bio', application_profile -> 'interests'
  from mismatched
  returning phone
)
update public.host_applications ha
set application_profile = (
      case when jsonb_typeof(ha.application_profile) = 'object' then ha.application_profile else '{}'::jsonb end
    ) || jsonb_build_object(
      'name', trim(m.display_name),
      'bio', trim(coalesce(m.bio, '')),
      'interests', to_jsonb(coalesce(m.interests, '{}'::text[]))
    )
from mismatched m
where ha.id = m.id;

commit;
