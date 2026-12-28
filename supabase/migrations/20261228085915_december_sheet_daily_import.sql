create function bar_manager_push_private.import_december_sheet_transfers(p_rows jsonb, p_preview boolean default true)
returns table (source_cell text, outcome text, linked_item uuid)
language plpgsql
set search_path = ''
as $$
declare
  entry record;
  sender_id uuid;
  recipient_id uuid;
  sender_user uuid;
  receiver_count integer;
  product_id uuid;
  match_count integer;
  match_item uuid;
  match_status text;
  transfer_id uuid;
  sent_time timestamptz;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Expected at most 500 sheet positions';
  end if;
  -- Serialize imports, including retries after a spreadsheet write fails.
  perform pg_advisory_xact_lock(72009819, 202612);

  for entry in
    with normalized as (
      select r.cell, r.day, trim(r.sender) as sender, trim(r.recipient) as recipient,
        regexp_replace(lower(translate(r.product, 'ёЁ', 'ее')), '[^а-яa-z0-9]', '', 'g') as product_key,
        nullif(trim(r.unit), '') as unit, r.quantity, nullif(trim(r.comment), '') as comment
      from jsonb_to_recordset(p_rows) r(cell text, day date, sender text, recipient text,
        product text, unit text, quantity numeric, comment text)
    ), products as (
      select n.*, case n.product_key
        when 'виноигристоеасти' then 'виноигристоеастивенето'
        else n.product_key end as catalog_key
      from normalized n
    )
    select p.*,
      count(*) over (partition by p.day, p.sender, p.recipient, p.catalog_key, p.quantity) as copies,
      count(*) over (partition by p.cell) as cell_copies
    from products p order by p.cell
  loop
    source_cell := entry.cell;
    linked_item := null;
    outcome := 'invalid_row';
    if entry.cell is null or entry.cell !~ '^[GIKMOQSU]([3-9]|[1-9][0-9]{1,6})$'
      or entry.day is null or entry.day < date '2026-12-01' or entry.day >= date '2027-01-01'
      or entry.quantity is null or entry.quantity not between 0.001 and 99999999999
      or round(entry.quantity, 3) <> entry.quantity or coalesce(entry.catalog_key, '') = ''
      or coalesce(entry.sender, '') = '' or coalesce(entry.recipient, '') = ''
      or entry.sender = entry.recipient or 'Хэппи' in (entry.sender, entry.recipient)
    then return next; continue;
    end if;
    if entry.copies <> 1 or entry.cell_copies <> 1 then
      outcome := 'duplicate_sheet_rows'; return next; continue;
    end if;

    select count(*), min(l.id::text)::uuid, min(p.id::text)::uuid
    into match_count, sender_id, sender_user
    from public.order_locations l
    join public.staff_locations sl on sl.location_id = l.id
    join public.profiles p on p.id = sl.user_id
    join public.roles r on r.id = p.role_id and r."Name" = 'Bartender'
    join auth.users u on u.id = p.id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
    where l.is_active and l.name = entry.sender;

    select count(*), min(l.id::text)::uuid into receiver_count, recipient_id
    from public.order_locations l where l.is_active and l.name = entry.recipient;
    if match_count <> 1 or receiver_count <> 1 then
      outcome := 'unclear_restaurant_or_sender'; return next; continue;
    end if;

    select count(*), min(n.id::text)::uuid into match_count, product_id
    from public.inventory_nomenclature n
    where n.is_active
      and regexp_replace(lower(translate(n.name, 'ёЁ', 'ее')), '[^а-яa-z0-9]', '', 'g') = entry.catalog_key
      and (entry.unit is null or lower(trim(n.unit)) = lower(entry.unit));
    if match_count <> 1 then
      outcome := 'unclear_product_or_unit'; return next; continue;
    end if;

    sent_time := entry.day::timestamp at time zone 'Europe/Moscow';
    select count(*), min(i.id::text)::uuid, min(t.status)
    into match_count, match_item, match_status
    from public.inventory_transfers t
    join public.inventory_transfer_items i on i.transfer_id = t.id
    where t.from_location_id = sender_id and t.to_location_id = recipient_id
      and t.sent_at >= sent_time
      and t.sent_at < ((entry.day + 1)::timestamp at time zone 'Europe/Moscow')
      and i.nomenclature_id = product_id and i.sent_quantity = entry.quantity;
    if match_count <> 0 then
      if match_count = 1 and match_status = 'pending_receipt' then
        outcome := 'found_pending'; linked_item := match_item;
      else
        outcome := 'existing_needs_review';
      end if;
      return next; continue;
    end if;
    if p_preview is distinct from false then
      outcome := 'ready'; return next; continue;
    end if;

    insert into public.inventory_transfers (
      from_location_id, to_location_id, created_by, status, created_at, sent_at, sender_comment
    ) values (
      sender_id, recipient_id, sender_user, 'pending_receipt', sent_time, sent_time, entry.comment
    ) returning id into transfer_id;

    insert into public.inventory_transfer_items (transfer_id, nomenclature_id, sent_quantity)
    values (transfer_id, product_id, entry.quantity) returning id into linked_item;

    insert into public.inventory_transfer_history (transfer_id, user_id, action, new_status, details)
    values (transfer_id, sender_user, 'imported_from_sheet', 'pending_receipt', jsonb_build_object(
      'spreadsheet_id', '16np_sQymcag7f5MepimuLeUjKidn3qrk2SB8GNwle2o',
      'sheet_id', 72009819, 'range', entry.cell, 'date_only', true, 'date_is_approximate', false
    ));

    outcome := 'imported';
    return next;
  end loop;
end
$$;

revoke all on function bar_manager_push_private.import_december_sheet_transfers(jsonb, boolean)
from public, anon, authenticated;
