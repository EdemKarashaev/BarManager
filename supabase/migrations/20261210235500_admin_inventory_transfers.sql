-- Administrators choose an origin explicitly. Ordinary staff keep their assigned origin.
create or replace function public.create_admin_inventory_transfer(
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_comment text default null
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_comment text := nullif(btrim(p_comment),'');
begin
  if auth.uid() is null or not public.bm_is_admin()
     or not public.bm_has_permission('transfers',2) then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;
  if p_from_location_id is null or p_to_location_id is null
     or p_from_location_id=p_to_location_id then
    raise exception 'Выберите разные рестораны отправителя и получателя';
  end if;
  if (select count(*) from public.order_locations
      where id in (p_from_location_id,p_to_location_id) and is_active) <> 2 then
    raise exception 'Выберите действующие рестораны';
  end if;
  if char_length(v_comment)>500 then
    raise exception 'Комментарий должен быть не длиннее 500 символов';
  end if;
  insert into public.inventory_transfers
     (from_location_id,to_location_id,created_by,status,sender_comment)
  values (p_from_location_id,p_to_location_id,auth.uid(),'draft',v_comment)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_admin_inventory_transfer(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.create_admin_inventory_transfer(uuid,uuid,text) to authenticated;

-- Existing draft mutation and sender review functions rely on the user's assigned
-- restaurant. Admins may instead act on documents that they themselves created.
-- Keeping created_by check ensures admins cannot impersonate another sender.

CREATE OR REPLACE FUNCTION public.add_inventory_transfer_item(p_transfer_id uuid, p_nomenclature_id uuid, p_quantity numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_transfer public.inventory_transfers%ROWTYPE;
  v_item_id uuid;
BEGIN
    IF NOT (public.bm_has_permission('transfers', 2)) THEN
        RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE = '42501';
    END IF;

  -- Проверяем авторизацию
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Необходимо авторизоваться';
  END IF;

  -- Проверяем количество
  IF p_quantity IS NULL
     OR p_quantity <= 0
     OR p_quantity > 99999999999
  THEN
    RAISE EXCEPTION 'Укажите корректное количество';
  END IF;

  -- Проверяем точность количества
  IF p_quantity <> round(p_quantity, 3) THEN
    RAISE EXCEPTION 'Допускается не более 3 знаков после запятой';
  END IF;

  -- Блокируем документ на время изменения
  SELECT *
  INTO v_transfer
  FROM public.inventory_transfers
  WHERE id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Перемещение не найдено';
  END IF;

  IF v_transfer.status <> 'draft' THEN
    RAISE EXCEPTION 'Редактировать можно только черновик';
  END IF;

  -- Проверяем отправителя и его ресторан
  IF v_transfer.created_by <> auth.uid()
     OR (NOT public.bm_is_admin() AND NOT EXISTS (
       SELECT 1
       FROM public.order_user_access
       WHERE user_id = auth.uid()
         AND location_id = v_transfer.from_location_id
     ))
  THEN
    RAISE EXCEPTION 'Нет прав на изменение перемещения';
  END IF;

  -- Проверяем товар
  IF NOT EXISTS (
    SELECT 1
    FROM public.inventory_nomenclature
    WHERE id = p_nomenclature_id
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'Товар не найден или неактивен';
  END IF;

  -- Добавляем товар или обновляем его количество
  INSERT INTO public.inventory_transfer_items (
    transfer_id,
    nomenclature_id,
    sent_quantity
  )
  VALUES (
    p_transfer_id,
    p_nomenclature_id,
    p_quantity
  )
  ON CONFLICT (transfer_id, nomenclature_id)
  DO UPDATE
  SET sent_quantity = EXCLUDED.sent_quantity
  RETURNING id INTO v_item_id;

  RETURN v_item_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.remove_inventory_transfer_item(p_transfer_id uuid, p_item_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_transfer public.inventory_transfers%ROWTYPE;
BEGIN
    IF NOT (public.bm_has_permission('transfers', 2)) THEN
        RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE = '42501';
    END IF;

  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Необходимо авторизоваться';
  END IF;

  SELECT *
  INTO v_transfer
  FROM public.inventory_transfers
  WHERE id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Перемещение не найдено';
  END IF;

  IF v_transfer.status <> 'draft' THEN
    RAISE EXCEPTION
      'Удалять товары можно только из черновика';
  END IF;

  IF v_transfer.created_by <> auth.uid()
     OR (NOT public.bm_is_admin() AND NOT EXISTS (
       SELECT 1
       FROM public.order_user_access
       WHERE user_id = auth.uid()
         AND location_id = v_transfer.from_location_id
     ))
  THEN
    RAISE EXCEPTION
      'Нет прав на изменение перемещения';
  END IF;

  DELETE FROM public.inventory_transfer_items
  WHERE id = p_item_id
    AND transfer_id = p_transfer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Товар не найден в перемещении';
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.review_inventory_transfer(p_transfer_id uuid, p_approve boolean, p_comment text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_transfer public.inventory_transfers%ROWTYPE;
  v_recipient uuid;
  v_status text;
BEGIN
    IF NOT (public.bm_has_permission('transfers', 2)) THEN
        RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE = '42501';
    END IF;

  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Необходимо войти в приложение';
  END IF;

  SELECT *
  INTO v_transfer
  FROM public.inventory_transfers
  WHERE id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Перемещение не найдено';
  END IF;

  IF v_transfer.status <> 'pending_sender' THEN
    RAISE EXCEPTION 'Перемещение не ожидает согласования';
  END IF;

  IF v_transfer.created_by <> auth.uid()
     OR (NOT public.bm_is_admin() AND NOT EXISTS (
       SELECT 1
       FROM public.order_user_access
       WHERE user_id = auth.uid()
         AND location_id = v_transfer.from_location_id
     ))
  THEN
    RAISE EXCEPTION 'Нет прав на согласование';
  END IF;

  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'Необходимо выбрать решение';
  END IF;

  IF NOT p_approve
     AND NULLIF(trim(p_comment), '') IS NULL
  THEN
    RAISE EXCEPTION 'Укажите причину отклонения';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.inventory_transfer_items
    WHERE transfer_id = p_transfer_id
      AND received_quantity IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Нет полученных количеств';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.inventory_transfer_items
    WHERE transfer_id = p_transfer_id
      AND received_quantity IS NULL
  ) THEN
    RAISE EXCEPTION 'Не все позиции проверены';
  END IF;

  SELECT p.id INTO v_recipient
  FROM public.profiles p
  JOIN public.roles r ON r.id=p.role_id
  JOIN public.role_permissions rp ON rp.role_id=r.id AND rp.section_key='transfers' AND rp.access_level>=2
  WHERE r."Name"='Bartender'
    AND (EXISTS (SELECT 1 FROM public.staff_locations sl WHERE sl.user_id=p.id AND sl.location_id=v_transfer.to_location_id)
      OR (NOT EXISTS (SELECT 1 FROM public.staff_locations sl WHERE sl.user_id=p.id)
        AND EXISTS (SELECT 1 FROM public.order_user_access a WHERE a.user_id=p.id AND a.location_id=v_transfer.to_location_id)))
  ORDER BY p.id LIMIT 1;

  IF p_approve THEN
    v_status := 'completed';

    UPDATE public.inventory_transfer_items
    SET agreed_quantity = received_quantity
    WHERE transfer_id = p_transfer_id;

    UPDATE public.inventory_transfers
    SET status = v_status,
        completed_at = now(),
        confirmed_by = auth.uid()
    WHERE id = p_transfer_id;
  ELSE
    v_status := 'disputed';

    UPDATE public.inventory_transfers
    SET status = v_status
    WHERE id = p_transfer_id;
  END IF;

  INSERT INTO public.inventory_transfer_history (
    transfer_id,
    user_id,
    action,
    old_status,
    new_status,
    details
  )
  VALUES (
    p_transfer_id,
    auth.uid(),
    CASE
      WHEN p_approve THEN 'approved'
      ELSE 'rejected'
    END,
    'pending_sender',
    v_status,
    jsonb_build_object(
      'comment', p_comment,
      'approved', p_approve
    )
  );

  IF v_recipient IS NOT NULL THEN
    INSERT INTO public.inventory_notifications (
      user_id,
      transfer_id,
      notification_type,
      title,
      message
    )
    VALUES (
      v_recipient,
      p_transfer_id,
      CASE
        WHEN p_approve THEN 'correction_approved'
        ELSE 'correction_rejected'
      END,
      CASE
        WHEN p_approve THEN 'Корректировка согласована'
        ELSE 'Корректировка отклонена'
      END,
      CASE
        WHEN p_approve THEN
          'Отправитель согласовал изменённое количество.'
        ELSE
          'Отправитель отклонил корректировку. Причина: '
          || trim(p_comment)
      END
    );
  END IF;

  RETURN v_status;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.send_inventory_transfer(p_transfer_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_transfer public.inventory_transfers%ROWTYPE;
  v_recipient uuid;
BEGIN
    IF NOT (public.bm_has_permission('transfers', 2)) THEN
        RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE = '42501';
    END IF;

  -- Проверяем авторизацию
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Необходимо войти в приложение';
  END IF;

  -- Блокируем документ на время операции
  SELECT *
  INTO v_transfer
  FROM public.inventory_transfers
  WHERE id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Перемещение не найдено';
  END IF;

  -- Только автор документа может отправить его
  IF v_transfer.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'Нет прав на отправку';
  END IF;

  -- Проверяем ресторан отправителя
  IF NOT public.bm_is_admin() AND NOT EXISTS (
    SELECT 1
    FROM public.order_user_access
    WHERE user_id = auth.uid()
      AND location_id = v_transfer.from_location_id
  ) THEN
    RAISE EXCEPTION 'Нет доступа к ресторану';
  END IF;

  IF v_transfer.status <> 'draft' THEN
    RAISE EXCEPTION 'Документ уже отправлен';
  END IF;

  -- Нельзя отправить пустой документ
  IF NOT EXISTS (
    SELECT 1
    FROM public.inventory_transfer_items
    WHERE transfer_id = p_transfer_id
  ) THEN
    RAISE EXCEPTION 'Добавьте хотя бы один товар';
  END IF;

  -- Находим бармена получателя
  SELECT p.id INTO v_recipient
  FROM public.profiles p
  JOIN public.roles r ON r.id=p.role_id
  JOIN public.role_permissions rp ON rp.role_id=r.id AND rp.section_key='transfers' AND rp.access_level>=2
  WHERE r."Name"='Bartender'
    AND (EXISTS (SELECT 1 FROM public.staff_locations sl WHERE sl.user_id=p.id AND sl.location_id=v_transfer.to_location_id)
      OR (NOT EXISTS (SELECT 1 FROM public.staff_locations sl WHERE sl.user_id=p.id)
        AND EXISTS (SELECT 1 FROM public.order_user_access a WHERE a.user_id=p.id AND a.location_id=v_transfer.to_location_id)))
  ORDER BY p.id LIMIT 1;

  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'У ресторана нет назначенного бармена';
  END IF;

  -- Меняем статус
  UPDATE public.inventory_transfers
  SET status = 'pending_receipt',
      sent_at = now()
  WHERE id = p_transfer_id;

  -- Сохраняем историю
  INSERT INTO public.inventory_transfer_history (
    transfer_id,
    user_id,
    action,
    old_status,
    new_status
  )
  VALUES (
    p_transfer_id,
    auth.uid(),
    'sent',
    'draft',
    'pending_receipt'
  );

  -- Создаём уведомление получателю
  INSERT INTO public.inventory_notifications (
    user_id,
    transfer_id,
    notification_type,
    title,
    message
  )
  VALUES (
    v_recipient,
    p_transfer_id,
    'incoming_transfer',
    'Новое перемещение',
    'В ваш ресторан отправлены товары. Подтвердите получение.'
  );
END;
$function$
;
