create function public.get_inventory_transfer_summary(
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
    and t.sent_at is not null
    and t.status <> 'draft'
    and (
      (p_before_sent_at is null and p_before_item_id is null)
      or (t.sent_at, i.id) < (p_before_sent_at, p_before_item_id)
    )
  order by t.sent_at desc, i.id desc
  limit 51;
$$;

revoke all on function public.get_inventory_transfer_summary(timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.get_inventory_transfer_summary(timestamptz, uuid)
  to authenticated;
