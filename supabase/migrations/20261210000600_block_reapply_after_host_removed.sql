-- Inactive or deleted Hosts cannot replace their Host record by applying
-- again from the app; they are told to contact support instead.
begin;

CREATE OR REPLACE FUNCTION public.submit_phone_host_application(input_phone text, input_application jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  application_id uuid;
  photo_review_id text;
  verified_phone text;
  stored_application jsonb;
  photo_review public.phone_content_moderation_items%rowtype;
  existing_status text;
begin
  if input_phone is null or input_phone !~ '^\+91[0-9]{10}$'
     or input_application is null
     or jsonb_typeof(input_application) <> 'object' then
    raise exception 'Invalid host application data';
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    verified_phone := pg_catalog.regexp_replace(
      coalesce(auth.jwt() ->> 'phone', ''),
      '[^0-9]',
      '',
      'g'
    );
    if auth.uid() is null or verified_phone !~ '^(91)?[0-9]{10}$'
       or ('+91' || right(verified_phone, 10)) is distinct from input_phone then
      raise exception 'Phone identity must match the verified session';
    end if;
  end if;

  if not exists (
    select 1
    from public.phone_profiles
    where phone = input_phone and gender = 'Female'
  ) then
    raise exception 'Only completed female profiles can apply to become a host';
  end if;

  -- A Host record that admin approved, paused or deleted is never replaced
  -- by a new application: that would hide the earlier decision and make
  -- the same person look like a new Host.
  select status into existing_status
  from public.host_applications
  where phone = input_phone
  for update;
  if existing_status = 'approved' then
    raise exception 'You are already an approved Host.' using errcode = '22023';
  elsif existing_status = 'inactive' then
    raise exception 'Your Host account is inactive. Please contact support to have it reactivated.' using errcode = '22023';
  elsif existing_status = 'archived' then
    raise exception 'Your Host account has been removed. Please contact support.' using errcode = '22023';
  end if;

  photo_review_id := input_application ->> 'photo_review_id';
  stored_application := input_application;
  if photo_review_id is not null then
    if photo_review_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid Host photo review reference';
    end if;

    select *
    into photo_review
    from public.phone_content_moderation_items
    where id = photo_review_id::uuid
      and owner_phone = input_phone
      and content_type = 'profile_photo';

    if not found then
      raise exception 'The selected Host photo could not be verified';
    end if;

    if photo_review.status = 'needs_review'
       and photo_review.storage_bucket = 'moderation-media'
       and photo_review.storage_path is not null then
      if input_application ? 'photo' then
        raise exception 'A pending Host photo must remain private';
      end if;
    elsif photo_review.status = 'approved'
       and photo_review.public_url is not null then
      stored_application := (input_application - 'photo_review_id')
        || jsonb_build_object('photo', photo_review.public_url);
    else
      raise exception 'Choose a different Host photo';
    end if;
  elsif coalesce(input_application ->> 'photo', '') !~* '^https?://' then
    raise exception 'Add a valid Host profile photo before submitting';
  end if;

  insert into public.host_applications (
    phone,
    status,
    application_profile,
    submitted_at
  )
  values (
    input_phone,
    'pending',
    stored_application,
    now()
  )
  on conflict (phone) where phone is not null do update set
    status = 'pending',
    application_profile = excluded.application_profile,
    submitted_at = now(),
    reviewed_at = null,
    review_note = null
  returning id into application_id;

  return application_id;
end;
$function$;

commit;
