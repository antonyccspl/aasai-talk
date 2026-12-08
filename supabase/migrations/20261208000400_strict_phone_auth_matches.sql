-- Stricter verified-phone check, matching the version already running on the
-- aasaitalk-dev project. Compared with 20261116000100 it:
--   * treats a 10-digit number as an Indian number (adds the 91 prefix) on
--     both the session phone and the input phone, and
--   * only matches a well-formed 91 + 10-digit number, so an empty or
--     malformed session phone can never match an empty or malformed input.
-- CREATE OR REPLACE keeps the existing grants.

create or replace function public.phone_auth_matches(input_phone text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  verified_digits text;
  input_digits text;
begin
  if coalesce(auth.role(), '') = 'service_role' then
    return true;
  end if;
  if auth.uid() is null or input_phone is null then
    return false;
  end if;

  verified_digits := pg_catalog.regexp_replace(
    coalesce(auth.jwt() ->> 'phone', ''),
    '[^0-9]',
    '',
    'g'
  );
  input_digits := pg_catalog.regexp_replace(input_phone, '[^0-9]', '', 'g');
  if length(verified_digits) = 10 then
    verified_digits := '91' || verified_digits;
  end if;
  if length(input_digits) = 10 then
    input_digits := '91' || input_digits;
  end if;
  return verified_digits ~ '^91[0-9]{10}$'
    and verified_digits = input_digits;
end;
$$;
