-- Allow administrators with staff management rights to assign the ADMIN role.
-- Public registration options and signup validation keep their existing role list.

CREATE OR REPLACE FUNCTION public.bm_staff_assignment_options()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
    v_options jsonb;
    v_admin_role jsonb;
BEGIN
    IF NOT public.bm_is_admin() THEN
        RAISE EXCEPTION 'Недостаточно прав';
    END IF;

    SELECT jsonb_build_object('id', r.id, 'name', r."Role")
    INTO STRICT v_admin_role
    FROM public.roles r
    WHERE r.id = 2 AND r."Name" = 'ADMIN';

    v_options := public.bm_registration_options();
    RETURN jsonb_set(
        v_options,
        '{roles}',
        (v_options->'roles') || jsonb_build_array(v_admin_role)
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.bm_staff_assignment_options() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bm_staff_assignment_options() TO authenticated;

CREATE OR REPLACE FUNCTION public.bm_staff_change_assignment(p_user_id uuid, p_role_id bigint, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    PERFORM pg_advisory_xact_lock(771026);

    IF NOT public.bm_is_admin() THEN
        RAISE EXCEPTION 'Недостаточно прав';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = p_user_id
    ) THEN
        RAISE EXCEPTION 'Сотрудник не найден';
    END IF;

    IF p_role_id = 2 AND EXISTS (
        SELECT 1
        FROM auth.users
        WHERE id = p_user_id AND banned_until > now()
    ) THEN
        RAISE EXCEPTION 'Разблокируйте сотрудника перед назначением администратором';
    END IF;

    -- Должность действующего администратора защищена от изменений.
    IF EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = p_user_id
          AND role_id = 2
    ) THEN
        RAISE EXCEPTION
            'Изменение административной роли запрещено';
    END IF;

    PERFORM public.bm_staff_assign(
        auth.uid(),
        p_user_id,
        p_role_id,
        p_location_id
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.bm_registration_review(p_request_id uuid, p_action text, p_role_id bigint DEFAULT NULL::bigint, p_location_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_request public.staff_registration_requests%ROWTYPE;
    v_role_id bigint;
    v_location_id uuid;
BEGIN
    IF auth.uid() IS NULL
       OR NOT public.bm_is_admin()
       OR NOT public.bm_has_permission('staff', 2)
    THEN
        RAISE EXCEPTION 'Недостаточно прав';
    END IF;

    IF p_action IS NULL
       OR p_action NOT IN ('approved', 'rejected')
    THEN
        RAISE EXCEPTION 'Недопустимое действие';
    END IF;

    SELECT *
    INTO v_request
    FROM public.staff_registration_requests
    WHERE id = p_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Заявка не найдена';
    END IF;

    IF v_request.status <> 'pending' THEN
        RAISE EXCEPTION 'Заявка уже рассмотрена';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = v_request.user_id
    ) THEN
        RAISE EXCEPTION
            'У сотрудника уже существует профиль';
    END IF;

    IF p_action = 'approved' THEN

        IF NOT EXISTS (
            SELECT 1
            FROM auth.users
            WHERE id = v_request.user_id
              AND (
                  banned_until IS NULL
                  OR banned_until <= now()
              )
        ) THEN
            RAISE EXCEPTION
                'Аккаунт заблокирован или не существует';
        END IF;

        v_role_id := COALESCE(
            p_role_id,
            v_request.requested_role_id
        );

        IF v_role_id <> 2 THEN
            v_location_id := COALESCE(
                p_location_id,
                v_request.requested_location_id
            );
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.roles
            WHERE id = v_role_id
              AND (
                  (id = 2 AND "Name" = 'ADMIN')
                  OR "Name" IN ('Bartender', 'JUNIOR_BARTENDER', 'Reader')
              )
        ) THEN
            RAISE EXCEPTION 'Недопустимая должность';
        END IF;

        PERFORM public.bm_staff_assign(
            auth.uid(),
            v_request.user_id,
            v_role_id,
            v_location_id
        );

    ELSE

        IF char_length(
            trim(COALESCE(p_reason, ''))
        ) = 0 THEN
            RAISE EXCEPTION 'Укажите причину отказа';
        END IF;

    END IF;

    UPDATE public.staff_registration_requests
    SET
        status = p_action,
        reviewed_at = now(),
        reviewed_by = auth.uid(),
        rejection_reason = CASE
            WHEN p_action = 'rejected'
            THEN left(trim(p_reason), 1000)
            ELSE NULL
        END
    WHERE id = p_request_id;

    INSERT INTO public.staff_audit_log (
        actor_id,
        target_user_id,
        action,
        details
    )
    VALUES (
        auth.uid(),
        v_request.user_id,
        'registration_' || p_action,
        jsonb_build_object(
            'request_id', p_request_id,
            'role_id', v_role_id,
            'location_id', v_location_id,
            'reason', CASE
                WHEN p_action = 'rejected'
                THEN left(trim(p_reason), 1000)
                ELSE NULL
            END
        )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.bm_registration_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF NOT public.bm_is_admin()
       OR NOT public.bm_has_permission('staff', 2)
    THEN
        RAISE EXCEPTION 'Недостаточно прав';
    END IF;

    RETURN COALESCE((
        SELECT jsonb_agg(
            jsonb_build_object(
                'id', q.id,
                'user_id', q.user_id,
                'first_name', q.first_name,
                'last_name', q.last_name,
                'email', u.email,
                'email_confirmed',
                    u.email_confirmed_at IS NOT NULL,
                'role_id', q.requested_role_id,
                'role_name', r."Role",
                'location_id', q.requested_location_id,
                'location_name', l.name,
                'assigned_role_id', assigned_role.id,
                'assigned_role_name', assigned_role."Role",
                'assigned_location_name', assigned_location.name,
                'status', q.status,
                'created_at', q.created_at,
                'reviewed_at', q.reviewed_at,
                'rejection_reason', q.rejection_reason
            )
            ORDER BY
                CASE WHEN q.status = 'pending'
                    THEN 0 ELSE 1 END,
                q.created_at DESC
        )
        FROM public.staff_registration_requests q
        JOIN auth.users u ON u.id = q.user_id
        JOIN public.roles r ON r.id = q.requested_role_id
        JOIN public.order_locations l
            ON l.id = q.requested_location_id
        LEFT JOIN LATERAL (
            SELECT a.details
            FROM public.staff_audit_log a
            WHERE q.status = 'approved'
              AND a.target_user_id = q.user_id
              AND a.action = 'registration_approved'
              AND a.details->>'request_id' = q.id::text
            ORDER BY a.created_at DESC, a.id DESC
            LIMIT 1
        ) approval ON true
        LEFT JOIN public.roles assigned_role
            ON assigned_role.id::text = approval.details->>'role_id'
        LEFT JOIN public.order_locations assigned_location
            ON assigned_location.id::text = approval.details->>'location_id'
    ), '[]'::jsonb);
END;
$function$;
