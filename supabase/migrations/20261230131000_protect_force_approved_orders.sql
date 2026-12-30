CREATE OR REPLACE FUNCTION public.bm_orders_review(p_order uuid, p_revision integer, p_action text, p_comment text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    o public.weekly_orders;
    v_force boolean;
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(771027, 1);

    IF auth.uid() IS NULL
       OR NOT public.order_is_admin() THEN
        RAISE EXCEPTION 'Только для администратора';
    END IF;

    SELECT *
    INTO o
    FROM public.weekly_orders
    WHERE id = p_order
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Заказ не найден';
    END IF;

    IF o.revision IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION
            'Заказ уже изменён. Обновите список.';
    END IF;

    v_force :=
        o.status IN ('draft', 'revision_requested')
        AND p_action = 'approved';

    IF p_action IS NULL OR NOT (
        v_force
        OR
        (o.status = 'submitted'
         AND p_action IN ('approved', 'revision_requested'))
        OR
        (o.status = 'approved'
         AND p_action = 'revision_requested')
    ) THEN
        RAISE EXCEPTION
            'Недопустимый переход статуса заказа';
    END IF;

    IF p_action = 'revision_requested'
       AND coalesce(trim(p_comment), '') = '' THEN
        RAISE EXCEPTION 'Укажите причину возврата';
    END IF;

    IF o.cycle_id IS NULL THEN
        RAISE EXCEPTION 'Заказ не привязан к периоду';
    END IF;

    IF v_force AND NOT EXISTS (
        SELECT 1
        FROM public.weekly_order_items
        WHERE order_id = o.id
          AND quantity > 0
    ) THEN
        RAISE EXCEPTION 'Нельзя забрать пустой заказ';
    END IF;

    UPDATE public.weekly_orders
    SET
        status = p_action,

        admin_force_accepted = v_force OR (
            p_action = 'approved'
            AND EXISTS (
                SELECT 1
                FROM public.order_cycles c
                WHERE c.id = o.cycle_id
                  AND c.checked_at IS NOT NULL
                  AND c.check_at <= now()
                  AND c.checked_at >= c.check_at
            )
        ),
        manager_comment = CASE
            WHEN v_force THEN
                'Заказ принудительно принят администратором'
            ELSE left(coalesce(p_comment, ''), 2000)
        END,
        submitted_at = CASE
            WHEN v_force THEN now()
            ELSE submitted_at
        END,
        manager_id = auth.uid(),
        reviewed_at = now(),
        revision = revision + 1,
        updated_at = now(),
        shared_minimum_returned_at = NULL,
        shared_submitted_items = NULL,
        shared_submitted_revision = NULL
    WHERE id = o.id;

    IF v_force THEN
        PERFORM bar_manager_orders_private
            .save_shared_commitments(o.id);

        PERFORM bar_manager_orders_private
            .shared_cycle_reconcile(o.cycle_id);
    END IF;
END;
$function$;
