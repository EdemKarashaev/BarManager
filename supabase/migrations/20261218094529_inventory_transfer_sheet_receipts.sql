alter table public.inventory_transfer_history
  alter column user_id drop not null,
  add constraint inventory_transfer_history_actor_required
    check (user_id is not null or action = 'received_from_sheet');

create function public.confirm_sheet_inventory_receipts(p_items jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  target record;
  confirmed integer := 0;
  changed boolean;
  next_status text;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Expected an array of marked items';
  end if;
  if jsonb_array_length(p_items) > 500 or exists (
    select 1 from jsonb_to_recordset(p_items) as mark(item_id uuid)
    group by mark.item_id having count(*) > 1
  ) then
    raise exception 'Too many or duplicate marked items';
  end if;

  -- Use the same transfer-row lock as app receipt and serialize in ID order.
  for target in
    select t.id
    from public.inventory_transfers t
    where t.status = 'pending_receipt'
      and t.sent_at >= '2026-12-01T00:00:00+03:00'
      and t.sent_at < '2027-01-01T00:00:00+03:00'
      and exists (
        select 1
        from public.inventory_transfer_items i
        join jsonb_to_recordset(p_items) as mark(item_id uuid, sent_quantity numeric, received_quantity numeric) on mark.item_id = i.id
        where i.transfer_id = t.id
      )
    order by t.id
    for update of t
  loop
    -- Process the transfer only when every line has a matching sent quantity and a receipt.
    if exists (
      select 1
      from public.inventory_transfer_items i
      where i.transfer_id = target.id
        and not exists (
          select 1
          from jsonb_to_recordset(p_items) as mark(item_id uuid, sent_quantity numeric, received_quantity numeric)
          where mark.item_id = i.id and mark.sent_quantity = i.sent_quantity
            and mark.received_quantity between 0 and 99999999999
            and mark.received_quantity = round(mark.received_quantity, 3)
        )
    ) then
      continue;
    end if;

    update public.inventory_transfer_items i
    set received_quantity = mark.received_quantity,
        agreed_quantity = case when mark.received_quantity = i.sent_quantity then i.sent_quantity end
    from jsonb_to_recordset(p_items) as mark(item_id uuid, sent_quantity numeric, received_quantity numeric)
    where i.id = mark.item_id and i.transfer_id = target.id;

    select exists (
      select 1 from public.inventory_transfer_items
      where transfer_id = target.id and received_quantity <> sent_quantity
    ) into changed;

    next_status := case when changed then 'pending_sender' else 'completed' end;

    update public.inventory_transfers
    set status = next_status, completed_at = case when changed then null else now() end, confirmed_by = null
    where id = target.id;

    if changed then
      insert into public.inventory_notifications (user_id, transfer_id, notification_type, title, message)
      select created_by, id, 'quantity_changed', 'Изменено количество перемещения',
        'Получатель указал другое количество в Google Таблице. Требуется согласование.'
      from public.inventory_transfers where id = target.id;
    end if;

    insert into public.inventory_transfer_history
      (transfer_id, user_id, action, old_status, new_status, details)
    values (target.id, null, 'received_from_sheet', 'pending_receipt', next_status,
      jsonb_build_object('spreadsheet_id', '16np_sQymcag7f5MepimuLeUjKidn3qrk2SB8GNwle2o', 'sheet_id', 72009819));

    confirmed := confirmed + 1;
  end loop;

  return confirmed;
end;
$$;

revoke all on function public.confirm_sheet_inventory_receipts(jsonb) from public, anon, authenticated;
grant execute on function public.confirm_sheet_inventory_receipts(jsonb) to service_role;

create function public.show_inventory_correction_in_staff_inbox()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  title_text text := 'Перемещение ждёт согласования';
  message_text text;
begin
  select 'Получатель указал другое количество. Откройте «Перемещения» → «Исходящие».' ||
    chr(10) || coalesce(string_agg(
      n.name || ' — отправлено ' || trim_scale(i.sent_quantity)::text ||
      ', принято ' || trim_scale(i.received_quantity)::text || ' ' || n.unit,
      chr(10) order by n.name
    ), '')
  into message_text
  from public.inventory_transfer_items i
  join public.inventory_nomenclature n on n.id = i.nomenclature_id
  where i.transfer_id = new.transfer_id and i.received_quantity <> i.sent_quantity;

  insert into bar_manager_push_private.staff_announcement_batches (id, recipient_id, title, message, recipient_count)
  values (new.id, new.user_id, title_text, left(message_text, 1000), 1);

  insert into public.bm_staff_announcements (batch_id, user_id, title, message)
  values (new.id, new.user_id, title_text, left(message_text, 1000));
  return new;
end;
$$;

revoke all on function public.show_inventory_correction_in_staff_inbox() from public, anon, authenticated;

create trigger show_inventory_correction_in_staff_inbox
after insert on public.inventory_notifications
for each row when (new.notification_type = 'quantity_changed')
execute function public.show_inventory_correction_in_staff_inbox();
