begin;
alter table public.inventory_transfers
  add column if not exists archived_at timestamptz;
alter table public.inventory_transfers
  add column if not exists archive_id uuid
  references public.transfer_summary_archives(id);
create index if not exists inventory_transfers_active_idx
  on public.inventory_transfers (sent_at, status)
  where archived_at is null;
create index if not exists inventory_transfers_archive_idx
  on public.inventory_transfers (archive_id)
  where archive_id is not null;
create or replace function public.get_inventory_transfer_summary(
  p_before_sent_at timestamptz default null,
  p_before_item_id uuid default null
)
returns table (
  item_id uuid,
  sent_at timestamptz,
  date_period text,
  sender text,
  recipient text,
  product text,
  unit text,
  sent_quantity numeric,
  received_quantity numeric,
  status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    i.id,
    t.sent_at,
    (
      select max(h.details->>'date_period')
      from public.inventory_transfer_history h
      where h.transfer_id = t.id
        and h.action = 'imported_from_sheet'
        and h.details->>'date_is_approximate' = 'true'
    ),
    sender.name::text,
    recipient.name::text,
    n.name::text,
    n.unit::text,
    i.sent_quantity,
    i.received_quantity,
    t.status::text
  from public.inventory_transfers t
  join public.inventory_transfer_items i on i.transfer_id = t.id
  join public.order_locations sender on sender.id = t.from_location_id
  join public.order_locations recipient on recipient.id = t.to_location_id
  join public.inventory_nomenclature n on n.id = i.nomenclature_id
  where (select public.bm_has_permission('transfers', 1))
    and (
      (select public.bm_has_permission('transfers', 2))
      or exists (
        select 1 from public.staff_locations sl
        where sl.user_id = (select auth.uid())
          and sl.location_id in (t.from_location_id, t.to_location_id)
      )
    )
    and t.archived_at is null
    and t.sent_at is not null
    and t.status <> 'draft'
    and (
      (p_before_sent_at is null and p_before_item_id is null)
      or (t.sent_at, i.id) < (p_before_sent_at, p_before_item_id)
    )
  order by t.sent_at desc, i.id desc
  limit 51;
$$;
create or replace function bar_manager_push_private.pending_transfer_reminder_messages()
returns table (user_id uuid, message text)
language sql
stable
set search_path = ''
as $$
  with pending as (
    select t.id, t.to_location_id, coalesce(t.sent_at, t.created_at) as sent_at,
      sender.name as sender_name, recipient.name as recipient_name,
      string_agg(
        n.name || ' — ' || replace(trim_scale(i.sent_quantity)::text, '.', ',') || ' ' || n.unit,
        ', ' order by n.name, i.id
      ) as items
    from public.inventory_transfers t
    join public.order_locations sender on sender.id = t.from_location_id
    join public.order_locations recipient on recipient.id = t.to_location_id
    left join public.inventory_transfer_items i on i.transfer_id = t.id
    left join public.inventory_nomenclature n on n.id = i.nomenclature_id
    where t.status = 'pending_receipt'
      and t.archived_at is null
      and recipient.is_active
      and sender.name <> 'Хэппи' and recipient.name <> 'Хэппи'
    group by t.id, sender.name, recipient.name
  )
  select sl.user_id,
    left(
      'Ожидают приёмки: ' || count(*) || '. Откройте «Перемещения» → «Входящие».' ||
      chr(10) || string_agg(
        to_char(p.sent_at at time zone 'Europe/Moscow', 'DD.MM.YYYY') || ' · ' ||
        p.sender_name || ' → ' || p.recipient_name || coalesce(': ' || p.items, ''),
        chr(10) order by p.sent_at desc, p.id
      ), 1000
    )
  from pending p
  join public.staff_locations sl on sl.location_id = p.to_location_id
  join public.profiles profile on profile.id = sl.user_id
  join public.roles role on role.id = profile.role_id
  join auth.users u on u.id = sl.user_id
  join public.role_permissions permission
    on permission.role_id = profile.role_id
    and permission.section_key = 'transfers'
    and permission.access_level >= 1
  where role."Name" in ('Bartender', 'JUNIOR_BARTENDER')
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
  group by sl.user_id;
$$;
create or replace function public.confirm_sheet_inventory_receipts(p_items jsonb)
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
      and t.archived_at is null
      and t.sent_at is not null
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
create or replace function public.guard_archived_inventory_transfer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.archived_at is not null then
    raise exception
      'Перемещение находится в архиве. Изменение запрещено.'
      using errcode = '55000';
  end if;

  if TG_OP = 'DELETE' then
    return old;
  end if;

  if (
    old.archived_at is distinct from new.archived_at
    or old.archive_id is distinct from new.archive_id
  ) and current_user not in ('postgres', 'service_role') then
    raise exception 'Архивирование доступно только серверу'
      using errcode = '42501';
  end if;

  return new;
end;
$$;
revoke all on function
  public.guard_archived_inventory_transfer()
  from public, anon, authenticated;
drop trigger if exists guard_archived_inventory_transfer
  on public.inventory_transfers;
create trigger guard_archived_inventory_transfer
before update or delete on public.inventory_transfers
for each row
execute function public.guard_archived_inventory_transfer();
alter table public.inventory_transfers
  add constraint inventory_transfer_archive_consistency
  check (
    (archived_at is null and archive_id is null)
    or
    (archived_at is not null and archive_id is not null)
  );
create or replace function public.guard_archived_transfer_items()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  parent_id uuid;
  archive_time timestamptz;
begin
  if TG_OP = 'UPDATE' then
    if old.transfer_id is distinct from new.transfer_id then
      raise exception 'Нельзя менять родительское перемещение';
    end if;
  end if;

  if TG_OP = 'DELETE' then
    parent_id := old.transfer_id;
  else
    parent_id := new.transfer_id;
  end if;

  select t.archived_at into archive_time
  from public.inventory_transfers t
  where t.id = parent_id
  for update;

  if archive_time is not null then
    raise exception 'Позиции архивного перемещения защищены'
      using errcode = '55000';
  end if;

  if TG_OP = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;
revoke all on function public.guard_archived_transfer_items()
from public, anon, authenticated;
create trigger guard_archived_transfer_items
before insert or update or delete
on public.inventory_transfer_items
for each row
execute function public.guard_archived_transfer_items();
commit;
