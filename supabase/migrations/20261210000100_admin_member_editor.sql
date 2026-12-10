-- Admin portal: edit a member's profile details (name, username, gender,
-- date of birth, city, bio, languages, interests) for members who entered
-- something wrong at sign-up. Uses the same rules as the app's own profile
-- form, keeps the sign-in record and the public profile in step, and writes
-- an audit entry with the before and after values.
begin;

create or replace function public.admin_update_member_details(
  input_phone text,
  input_profile jsonb,
  input_admin_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_row public.phone_profiles%rowtype;
  identity_profile jsonb;
  profile_name text := nullif(trim(input_profile ->> 'display_name'), '');
  profile_username text := nullif(trim(input_profile ->> 'username'), '');
  profile_gender text := input_profile ->> 'gender';
  profile_dob text := input_profile ->> 'date_of_birth';
  profile_city text := trim(coalesce(input_profile ->> 'city', ''));
  profile_bio text := trim(coalesce(input_profile ->> 'bio', ''));
  profile_languages text[];
  profile_interests text[];
  changed_at timestamptz := now();
begin
  if coalesce(input_phone, '') !~ '^\+91[0-9]{10}$'
     or input_admin_user_id is null
     or input_profile is null or jsonb_typeof(input_profile) <> 'object' then
    raise exception 'Invalid member edit data' using errcode = '22023';
  end if;

  if profile_gender is null or profile_gender not in ('Male', 'Female')
     or profile_name is null or char_length(profile_name) not between 2 and 50
     or profile_name ~ '[\r\n]'
     or profile_username is null or profile_username !~ '^[A-Za-z0-9_]{3,20}$'
     or profile_dob is null or not pg_catalog.pg_input_is_valid(profile_dob, 'date')
     or char_length(profile_city) not between 2 and 80
     or char_length(profile_bio) > 500 then
    raise exception 'Check the member details: name, username, gender, date of birth and city are required' using errcode = '22023';
  end if;
  if profile_dob::date > current_date - interval '18 years' then
    raise exception 'The member must be at least 18 years old' using errcode = '22023';
  end if;
  if jsonb_typeof(input_profile -> 'languages') is distinct from 'array'
     or jsonb_typeof(input_profile -> 'interests') is distinct from 'array'
     or jsonb_array_length(input_profile -> 'languages') not between 1 and 4
     or jsonb_array_length(input_profile -> 'interests') not between 1 and 6
     or exists (
       select 1 from jsonb_array_elements(input_profile -> 'languages') item(value)
       where jsonb_typeof(value) <> 'string' or length(trim(value #>> '{}')) not between 1 and 40
     )
     or exists (
       select 1 from jsonb_array_elements(input_profile -> 'interests') item(value)
       where jsonb_typeof(value) <> 'string' or length(trim(value #>> '{}')) not between 1 and 40
     ) then
    raise exception 'Choose 1 to 4 languages and 1 to 6 interests' using errcode = '22023';
  end if;
  select array(select distinct trim(value) from jsonb_array_elements_text(input_profile -> 'languages') value)
  into profile_languages;
  select array(select distinct trim(value) from jsonb_array_elements_text(input_profile -> 'interests') value)
  into profile_interests;

  select * into profile_row
  from public.phone_profiles
  where phone = input_phone
  for update;
  if not found then raise exception 'Member profile was not found'; end if;

  select profile into identity_profile
  from public.phone_identities
  where phone = input_phone
  for update;
  if not found then raise exception 'Member sign-in record was not found'; end if;

  if exists (
    select 1 from public.phone_profiles
    where lower(username) = lower(profile_username) and phone <> input_phone
  ) then
    raise exception 'That username is already in use' using errcode = '23505';
  end if;

  if profile_gender is distinct from profile_row.gender then
    -- Hosts are set up through the Host review, so their gender is not
    -- changed here; a live call is billed by the gender it started with.
    if exists (
      select 1 from public.host_applications
      where phone = input_phone and status in ('pending', 'approved', 'inactive')
    ) then
      raise exception 'This person is a Host or has a Host application, so their gender cannot be changed here' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.call_sessions
      where (caller_phone = input_phone or host_phone = input_phone)
        and status in ('ringing', 'connected')
    ) then
      raise exception 'The member is in a call. Try again after the call ends' using errcode = '22023';
    end if;
  end if;

  update public.phone_profiles
  set display_name = profile_name,
      username = profile_username,
      gender = profile_gender,
      date_of_birth = profile_dob::date,
      city = profile_city,
      bio = profile_bio,
      languages = profile_languages,
      interests = profile_interests,
      updated_at = changed_at
  where phone = input_phone;

  update public.phone_identities
  set profile = coalesce(identity_profile, '{}'::jsonb) || jsonb_build_object(
        'name', profile_name,
        'username', profile_username,
        'gender', profile_gender,
        'dob', profile_dob,
        'city', profile_city,
        'bio', profile_bio,
        'languages', to_jsonb(profile_languages),
        'interests', to_jsonb(profile_interests)
      ),
      updated_at = changed_at
  where phone = input_phone;

  insert into public.admin_audit_logs (
    admin_user_id, action, entity_type, entity_id, before_state, after_state
  ) values (
    input_admin_user_id,
    'member_details_updated',
    'phone_user',
    input_phone,
    jsonb_build_object(
      'display_name', profile_row.display_name,
      'username', profile_row.username,
      'gender', profile_row.gender,
      'date_of_birth', profile_row.date_of_birth,
      'city', profile_row.city,
      'bio', profile_row.bio,
      'languages', profile_row.languages,
      'interests', profile_row.interests
    ),
    jsonb_build_object(
      'display_name', profile_name,
      'username', profile_username,
      'gender', profile_gender,
      'date_of_birth', profile_dob,
      'city', profile_city,
      'bio', profile_bio,
      'languages', profile_languages,
      'interests', profile_interests
    )
  );

  return jsonb_build_object('ok', true, 'gender_changed', profile_gender is distinct from profile_row.gender);
end;
$$;

revoke all on function public.admin_update_member_details(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.admin_update_member_details(text, jsonb, uuid) to service_role;

commit;
