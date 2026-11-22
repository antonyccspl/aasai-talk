begin;

create index if not exists call_sessions_created_id_idx
  on public.call_sessions(created_at desc, id desc);
create index if not exists phone_call_minute_ledger_call_session_idx
  on public.phone_call_minute_ledger(call_session_id);
create index if not exists phone_call_mode_switch_ledger_call_session_idx
  on public.phone_call_mode_switch_ledger(call_session_id);
create index if not exists phone_wallet_ledger_call_session_idx
  on public.phone_wallet_ledger(call_session_id);
create index if not exists phone_host_earnings_ledger_call_session_idx
  on public.phone_host_earnings_ledger(call_session_id);

create or replace function public.admin_phone_call_history(
  input_limit integer default 100,
  input_before_created_at timestamptz default null,
  input_before_id uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with selected_calls as materialized (
    select session_row.*
    from public.call_sessions session_row
    where input_before_created_at is null
      or (
        input_before_id is not null
        and (
          session_row.created_at < input_before_created_at
          or (
            session_row.created_at = input_before_created_at
            and session_row.id < input_before_id
          )
        )
      )
    order by session_row.created_at desc, session_row.id desc
    limit least(greatest(coalesce(input_limit, 100), 1), 100) + 1
  ),
  returned_calls as materialized (
    select selected.*
    from selected_calls selected
    order by selected.created_at desc, selected.id desc
    limit least(greatest(coalesce(input_limit, 100), 1), 100)
  ),
  coin_charge_events as (
    select session_row.id as call_session_id, -minute_charge.coin_delta as coins
    from returned_calls session_row
    join public.phone_call_minute_ledger minute_charge
      on minute_charge.call_session_id = session_row.id
      and minute_charge.phone = session_row.caller_phone

    union all

    select session_row.id, -upgrade.coin_delta
    from returned_calls session_row
    join public.phone_call_mode_switch_ledger upgrade
      on upgrade.call_session_id = session_row.id
      and upgrade.phone = session_row.caller_phone

    union all

    select session_row.id, -settlement.coin_delta
    from returned_calls session_row
    join public.phone_wallet_ledger settlement
      on settlement.call_session_id = session_row.id
      and settlement.phone = session_row.caller_phone
      and settlement.coin_delta < 0
  ),
  coin_totals as (
    select call_session_id, sum(coins)::bigint as coins_spent
    from coin_charge_events
    group by call_session_id
  ),
  host_earning_events as (
    select session_row.id as call_session_id, earnings.earnings_paise
    from returned_calls session_row
    join public.phone_host_earnings_ledger earnings
      on earnings.call_session_id = session_row.id
      and earnings.host_phone = session_row.host_phone

    union all

    select session_row.id, settlement.earnings_delta_paise
    from returned_calls session_row
    join public.phone_wallet_ledger settlement
      on settlement.call_session_id = session_row.id
      and settlement.phone = session_row.host_phone
      and settlement.earnings_delta_paise > 0
    where not exists (
      select 1
      from public.phone_host_earnings_ledger earnings
      where earnings.source_id = settlement.id
    )
  ),
  host_earning_totals as (
    select call_session_id, sum(earnings_paise)::bigint as host_earnings_paise
    from host_earning_events
    group by call_session_id
  ),
  call_rows as (
    select
      session_row.id,
      session_row.created_at,
      jsonb_build_object(
        'id', session_row.id,
        'caller_phone', session_row.caller_phone,
        'host_phone', session_row.host_phone,
        'caller_name', coalesce(
          nullif(trim(caller_profile.display_name), ''),
          nullif(trim(caller_profile.username), ''),
          session_row.caller_phone
        ),
        'host_name', coalesce(
          nullif(trim(host_application.application_profile ->> 'name'), ''),
          nullif(trim(host_profile.display_name), ''),
          nullif(trim(host_profile.username), ''),
          session_row.host_phone
        ),
        'call_type', session_row.call_type,
        'status', session_row.status,
        'created_at', session_row.created_at,
        'started_at', coalesce(session_row.connected_at, session_row.started_at),
        'ended_at', session_row.ended_at,
        'duration_seconds', case
          when session_row.status = 'connected' and session_row.connected_at is not null
            then greatest(
              session_row.duration_seconds,
              floor(extract(epoch from now() - session_row.connected_at))::integer
            )
          else greatest(session_row.duration_seconds, 0)
        end,
        'coins_spent', coalesce(coin_totals.coins_spent, 0),
        'host_earnings_paise',
          coalesce(host_earning_totals.host_earnings_paise, 0)
      ) as item
    from returned_calls session_row
    left join public.phone_profiles caller_profile
      on caller_profile.phone = session_row.caller_phone
    left join public.phone_profiles host_profile
      on host_profile.phone = session_row.host_phone
    left join lateral (
      select application.application_profile
      from public.host_applications application
      where application.phone = session_row.host_phone
        and application.status = 'approved'
      order by application.submitted_at desc
      limit 1
    ) host_application on true
    left join coin_totals
      on coin_totals.call_session_id = session_row.id
    left join host_earning_totals
      on host_earning_totals.call_session_id = session_row.id
  ),
  counts as (
    select count(*) > least(greatest(coalesce(input_limit, 100), 1), 100)
      as has_more
    from selected_calls
  )
  select jsonb_build_object(
    'items',
      coalesce(
        (
          select jsonb_agg(call_rows.item order by call_rows.created_at desc, call_rows.id desc)
          from call_rows
        ),
        '[]'::jsonb
      ),
    'has_more',
      counts.has_more
  )
  from counts;
$$;

revoke all on function public.admin_phone_call_history(integer, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.admin_phone_call_history(integer, timestamptz, uuid)
  to service_role;

notify pgrst, 'reload schema';

commit;
