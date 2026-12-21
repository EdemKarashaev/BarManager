-- Enable the existing shared-minimum scheduler for new regular periods.
-- Preserve existing check times and leave past periods and additional orders untouched.
CREATE OR REPLACE FUNCTION bar_manager_orders_private.assign_order_cycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_cycle_id uuid;
    v_cycle_week date;
    v_check_time time without time zone;
BEGIN
    IF NEW.cycle_id IS NOT NULL THEN

        SELECT c.week_start
        INTO v_cycle_week
        FROM public.order_cycles c
        WHERE c.id = NEW.cycle_id;

        IF NOT FOUND
           OR v_cycle_week IS DISTINCT FROM NEW.week_start
        THEN
            RAISE EXCEPTION
                'Некорректный период заказа';
        END IF;

        RETURN NEW;
    END IF;

    IF NEW.week_start IS NULL THEN
        RAISE EXCEPTION 'Не указана неделя заказа';
    END IF;

    SELECT c.id
    INTO v_cycle_id
    FROM public.order_cycles c
    WHERE c.week_start = NEW.week_start
      AND c.cycle_type = 'regular';

    IF v_cycle_id IS NULL THEN

        SELECT s.check_time
        INTO v_check_time
        FROM public.order_shared_settings s
        WHERE s.id = 1;

        INSERT INTO public.order_cycles (
            name,
            week_start,
            cycle_type,
            status,
            check_at,
            auto_check_enabled
        )
        VALUES (
            'Основной заказ — ' ||
                to_char(NEW.week_start, 'DD.MM.YYYY'),

            NEW.week_start,

            'regular',

            'open',

            (
                NEW.week_start +
                coalesce(v_check_time, time '13:00')
            ) AT TIME ZONE 'Europe/Moscow',

            true
        )
        ON CONFLICT (week_start)
        WHERE cycle_type = 'regular'
        DO NOTHING;

        SELECT c.id
        INTO v_cycle_id
        FROM public.order_cycles c
        WHERE c.week_start = NEW.week_start
          AND c.cycle_type = 'regular';

    END IF;

    NEW.cycle_id := v_cycle_id;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION bar_manager_orders_private.ensure_next_regular_cycle()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    next_monday date;
BEGIN
    PERFORM pg_advisory_xact_lock(771027, 1);

    next_monday :=
        date_trunc(
            'week',
            now() AT TIME ZONE 'Europe/Moscow'
        )::date + 7;

    INSERT INTO public.order_cycles (
        name,
        week_start,
        cycle_type,
        status,
        check_at,
        auto_check_enabled
    )
    VALUES (
        'Основной заказ — ' ||
            to_char(next_monday, 'DD.MM.YYYY'),
        next_monday,
        'regular',
        'open',
        (next_monday + time '13:00')
            AT TIME ZONE 'Europe/Moscow',
        true
    )
    ON CONFLICT (week_start)
    WHERE cycle_type = 'regular'
    DO UPDATE SET
        status = 'open',
        auto_check_enabled = true,
        updated_at = now()
    WHERE public.order_cycles.status = 'planned';
END;
$function$
;

-- Do not run any overdue order: enable only future regular periods.
select pg_catalog.pg_advisory_xact_lock(771027, 1);
update public.order_cycles
set auto_check_enabled = true, updated_at = now()
where cycle_type = 'regular' and status = 'open'
  and checked_at is null and check_at > now() and not auto_check_enabled;
