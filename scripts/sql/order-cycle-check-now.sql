-- Run once in Supabase SQL Editor before publishing the updated app.
-- Intentionally does not run the check for any existing order.
begin;

create schema if not exists bar_manager_manual_check_private;
revoke all on schema bar_manager_manual_check_private from public, anon, authenticated;
grant usage on schema bar_manager_manual_check_private to authenticated;

create or replace function bar_manager_manual_check_private.check_now(p_cycle_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_cycle public.order_cycles%rowtype;
    v_missing text;
    v_returned integer;
    v_now timestamptz;
begin
    if auth.uid() is null or public.order_is_admin() is distinct from true then
        raise exception 'Только для администратора';
    end if;

    -- Serialize with submission, review and the existing shared-minimum scheduler.
    perform pg_catalog.pg_advisory_xact_lock(771027, 1);
    select * into v_cycle from public.order_cycles
    where id = p_cycle_id for update;

    if not found or v_cycle.status <> 'open' then
        raise exception 'Период заказа не открыт';
    end if;

    if v_cycle.checked_at is not null then
        return jsonb_build_object('already_checked', true, 'check_at', v_cycle.check_at,
            'checked_at', v_cycle.checked_at, 'returned', 0);
    end if;

    if not v_cycle.auto_check_enabled or not exists (
        select 1 from public.order_shared_settings where id = 1 and enabled
    ) then
        raise exception 'Проверка общих минимумов отключена для этого периода';
    end if;

    if not exists (select 1 from public.order_locations where is_active) then
        raise exception 'Нет активных ресторанов';
    end if;

    select string_agg(l.name, ', ' order by l.name) into v_missing
    from public.order_locations l
    where l.is_active and not exists (
        select 1 from public.weekly_orders o
        where o.cycle_id = p_cycle_id and o.location_id = l.id
          and o.status in ('submitted', 'approved')
    );

    if v_missing is not null then
        raise exception 'Ещё не отправили заказ: %', v_missing;
    end if;

    -- The existing minimum-check procedures require check_at <= now().
    -- Move only an early selected period's deadline to the current transaction time.
    v_now := now();
    update public.order_cycles
      set check_at = least(check_at, v_now), updated_at = v_now
      where id = p_cycle_id returning * into v_cycle;

    v_returned := bar_manager_orders_private.shared_cycle_return_orders(p_cycle_id);
    update public.order_cycles set checked_at = v_now, updated_at = v_now
      where id = p_cycle_id;
    perform bar_manager_orders_private.sync_shared_notifications(p_cycle_id);

    return jsonb_build_object('already_checked', false, 'check_at', v_cycle.check_at,
        'checked_at', v_now, 'returned', v_returned);
end;
$$;

revoke all on function bar_manager_manual_check_private.check_now(uuid) from public, anon, authenticated;
grant execute on function bar_manager_manual_check_private.check_now(uuid) to authenticated;

create or replace function public.bm_orders_cycle_check_now(p_cycle_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
    select bar_manager_manual_check_private.check_now(p_cycle_id);
$$;

revoke all on function public.bm_orders_cycle_check_now(uuid) from public, anon, authenticated;
grant execute on function public.bm_orders_cycle_check_now(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
