create function public.send_admin_inventory_transfer(
  p_request_id uuid,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_items jsonb,
  p_comment text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  recipient uuid;
  sender_name text;
  clean_comment text := nullif(btrim(p_comment), '');
  request_details jsonb := jsonb_build_object(
    'from', p_from_location_id, 'to', p_to_location_id,
    'items', p_items, 'comment', clean_comment
  );
  sent_time timestamptz := now();
  notification_title text := 'Новое перемещение';
  notification_message text;
begin
  if actor is null or not public.bm_is_admin() or not public.bm_has_permission('transfers', 2) then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;

  if p_request_id is null or p_from_location_id is null or p_to_location_id is null
    or p_from_location_id = p_to_location_id then
    raise exception 'Выберите два разных ресторана';
  end if;

  -- Serialize retries with the same request ID, before checking for prior success.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  if exists (select 1 from public.inventory_transfers where id = p_request_id) then
    if exists (
      select 1 from public.inventory_transfer_history
      where transfer_id = p_request_id and user_id = actor and action = 'sent_by_admin'
        and details = request_details
    ) then
      return p_request_id;
    end if;
    raise exception 'Этот идентификатор уже использован для другого перемещения';
  end if;

  select name into sender_name
  from public.order_locations where id = p_from_location_id and is_active;

  if sender_name is null or not exists (
    select 1 from public.order_locations where id = p_to_location_id and is_active
  ) then
    raise exception 'Один из ресторанов не найден или неактивен';
  end if;

  select a.user_id into recipient
  from public.order_user_access a
  join public.profiles p on p.id = a.user_id and p.role_id = 1
  join auth.users u on u.id = a.user_id and u.deleted_at is null
    and coalesce(u.banned_until <= now(), true)
  join public.role_permissions rp on rp.role_id = p.role_id
    and rp.section_key = 'transfers' and rp.access_level >= 2
  where a.location_id = p_to_location_id
  order by a.user_id
  limit 1;

  if recipient is null then
    raise exception 'У ресторана-получателя нет назначенного старшего бармена с правом приёмки';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Укажите товары для перемещения';
  end if;
  if jsonb_array_length(p_items) = 0 or char_length(clean_comment) > 500 then
    raise exception 'Добавьте товары и проверьте длину комментария';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_items) as entry(product_id uuid, quantity numeric)
    left join public.inventory_nomenclature n on n.id = entry.product_id and n.is_active
    where n.id is null or quantity is null or quantity <= 0 or quantity > 99999999999
      or quantity <> round(quantity, 3)
  ) or (
    select count(distinct product_id) from jsonb_to_recordset(p_items) as entry(product_id uuid)
  ) <> jsonb_array_length(p_items) then
    raise exception 'Проверьте товары и количество. Один товар можно указать один раз';
  end if;

  insert into public.inventory_transfers
    (id, from_location_id, to_location_id, created_by, status, sent_at, sender_comment)
  values (p_request_id, p_from_location_id, p_to_location_id, actor, 'pending_receipt', sent_time, clean_comment);

  insert into public.inventory_transfer_items (transfer_id, nomenclature_id, sent_quantity)
  select p_request_id, product_id, quantity
  from jsonb_to_recordset(p_items) as entry(product_id uuid, quantity numeric);

  insert into public.inventory_transfer_history (transfer_id, user_id, action, new_status, details)
  values (p_request_id, actor, 'sent_by_admin', 'pending_receipt', request_details);

  select to_char(sent_time at time zone 'Europe/Moscow', 'DD.MM.YYYY') || ' · Отправитель: ' ||
    sender_name || chr(10) || string_agg(n.name || ' — ' || trim_scale(i.sent_quantity)::text || ' ' || n.unit, chr(10) order by n.name)
  into notification_message
  from public.inventory_transfer_items i
  join public.inventory_nomenclature n on n.id = i.nomenclature_id
  where i.transfer_id = p_request_id;

  notification_message := left(notification_message, 900) || chr(10) ||
    'Подтвердите получение в разделе «Перемещения» → «Входящие».';

  insert into bar_manager_push_private.staff_announcement_batches (id, sender_id, recipient_id, title, message, recipient_count)
  values (p_request_id, actor, recipient, notification_title, notification_message, 1);

  insert into public.bm_staff_announcements (batch_id, user_id, title, message)
  values (p_request_id, recipient, notification_title, notification_message);

  return p_request_id;
end;
$$;

revoke all on function public.send_admin_inventory_transfer(uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.send_admin_inventory_transfer(uuid, uuid, uuid, jsonb, text) to authenticated;

create function public.require_senior_for_admin_transfer_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'pending_receipt'
    and new.status in ('completed', 'pending_sender')
    and exists (
      select 1 from public.inventory_transfer_history
      where transfer_id = old.id and action = 'sent_by_admin'
    )
    and not exists (
      select 1
      from public.order_user_access a
      join public.profiles p on p.id = a.user_id and p.role_id = 1
      where a.location_id = old.to_location_id and a.user_id = auth.uid()
    ) then
    raise exception 'Подтвердить приёмку может старший бармен ресторана-получателя'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.require_senior_for_admin_transfer_receipt() from public, anon, authenticated;

create trigger require_senior_for_admin_transfer_receipt
before update of status on public.inventory_transfers
for each row when (old.status is distinct from new.status)
execute function public.require_senior_for_admin_transfer_receipt();

create policy inventory_transfers_read_own_admin on public.inventory_transfers
for select to authenticated
using (created_by = (select auth.uid()) and (select public.bm_is_admin()));

create function public.get_inventory_transfer_locations(p_active_only boolean default false)
returns table(id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.name::text
  from public.order_locations l
  where public.bm_has_permission('transfers', 1)
    and (not p_active_only or l.is_active)
    and (
      (l.is_active and public.bm_is_admin())
      or exists (
        select 1 from public.inventory_transfers t
        where l.id in (t.from_location_id, t.to_location_id)
          and public.can_view_inventory_transfer(t.from_location_id, t.to_location_id)
      )
    )
  order by l.name;
$$;

revoke all on function public.get_inventory_transfer_locations(boolean) from public, anon, authenticated;
grant execute on function public.get_inventory_transfer_locations(boolean) to authenticated;
