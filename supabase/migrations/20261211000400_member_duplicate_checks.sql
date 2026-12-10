-- Admin fraud checks for members: find accounts that look like the same
-- person or the same phone.
-- * phone_device_accounts remembers which accounts signed in on which
--   device. Push tokens are replaced when another account signs in on the
--   same phone, so the history is kept here, as a SHA-256 hash only.
-- * admin_member_duplicate_matches() compares the given members with
--   everyone: same device, same name and date of birth, or same name with
--   a phone number one digit apart.
begin;

create table if not exists public.phone_device_accounts (
  device_hash text not null,
  phone text not null references public.phone_identities(phone) on update cascade on delete cascade,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (device_hash, phone)
);
create index if not exists phone_device_accounts_phone_idx on public.phone_device_accounts (phone);
alter table public.phone_device_accounts enable row level security;
revoke all on public.phone_device_accounts from public, anon, authenticated;

create or replace function public.record_phone_device_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  device text;
begin
  device := case tg_table_name
    when 'phone_push_tokens' then new.provider || ':' || new.push_token
    else 'web:' || new.endpoint
  end;
  insert into public.phone_device_accounts (device_hash, phone)
  values (encode(extensions.digest(device, 'sha256'), 'hex'), new.phone)
  on conflict (device_hash, phone) do update set last_seen_at = now();
  return new;
end;
$$;

drop trigger if exists record_device_account on public.phone_push_tokens;
create trigger record_device_account
  after insert or update of phone, push_token on public.phone_push_tokens
  for each row execute function public.record_phone_device_account();

drop trigger if exists record_device_account on public.phone_web_push_subscriptions;
create trigger record_device_account
  after insert or update of phone, endpoint on public.phone_web_push_subscriptions
  for each row execute function public.record_phone_device_account();

-- Start from the devices registered today.
insert into public.phone_device_accounts (device_hash, phone)
select encode(extensions.digest(provider || ':' || push_token, 'sha256'), 'hex'), phone
from public.phone_push_tokens
on conflict do nothing;
insert into public.phone_device_accounts (device_hash, phone)
select encode(extensions.digest('web:' || endpoint, 'sha256'), 'hex'), phone
from public.phone_web_push_subscriptions
on conflict do nothing;

create or replace function public.admin_member_duplicate_matches(input_phones text[])
returns table (phone text, other_phone text, other_name text, reasons text[])
language sql
stable
security definer
set search_path = ''
as $$
  with everyone as (
    select profile.phone,
      profile.display_name,
      lower(regexp_replace(trim(coalesce(profile.display_name, '')), '\s+', ' ', 'g')) as name_key,
      profile.date_of_birth,
      right(regexp_replace(profile.phone, '\D', '', 'g'), 10) as digits
    from public.phone_profiles profile
  ),
  targets as (
    select * from everyone where everyone.phone = any(input_phones)
  ),
  shared_device as (
    select distinct mine.phone, theirs.phone as other_phone
    from public.phone_device_accounts mine
    join public.phone_device_accounts theirs
      on theirs.device_hash = mine.device_hash and theirs.phone <> mine.phone
    where mine.phone = any(input_phones)
  ),
  candidates as (
    select target.phone, other.phone as other_phone, other.display_name as other_name,
      array_remove(array[
        case when exists (
          select 1 from shared_device device
          where device.phone = target.phone and device.other_phone = other.phone
        ) then 'Signed in on the same phone' end,
        case when target.name_key <> '' and target.name_key = other.name_key
          and target.date_of_birth is not null and target.date_of_birth = other.date_of_birth
          then 'Same name and date of birth' end,
        case when target.name_key <> '' and target.name_key = other.name_key
          and length(target.digits) = 10 and length(other.digits) = 10
          and (
            select count(*) from generate_series(1, 10) position
            where substr(target.digits, position, 1) <> substr(other.digits, position, 1)
          ) = 1
          then 'Same name, phone number one digit apart' end
      ], null) as reasons
    from targets target
    join everyone other
      on other.phone <> target.phone
     and (
       (target.name_key <> '' and other.name_key = target.name_key)
       or exists (
         select 1 from shared_device device
         where device.phone = target.phone and device.other_phone = other.phone
       )
     )
  )
  select candidates.phone, candidates.other_phone, candidates.other_name, candidates.reasons
  from candidates
  where cardinality(candidates.reasons) > 0;
$$;

revoke all on function public.admin_member_duplicate_matches(text[]) from public, anon, authenticated;
grant execute on function public.admin_member_duplicate_matches(text[]) to service_role;

commit;
