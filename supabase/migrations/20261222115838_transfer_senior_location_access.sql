-- Restrict management and daily reminders to the existing senior bartender role.
update public.role_permissions rp
set access_level = 0
from public.roles r
where r.id = rp.role_id and r."Name" = 'JUNIOR_BARTENDER'
  and rp.section_key = 'transfers' and rp.access_level = 1;

create or replace function bar_manager_push_private.pending_transfer_reminder_messages()
returns table (user_id uuid, message text)
language sql
stable
set search_path = ''
as $$
  with pending as (
    select t.id, t.to_location_id, t.sent_at, sender.name as sender_name,
      recipient.name as recipient_name,
      string_agg(
        n.name || ' — ' || replace(trim_scale(i.sent_quantity)::text, '.', ',') || ' ' || n.unit,
        ', ' order by n.name, i.id
      ) as items
    from public.inventory_transfers t
    join public.order_locations sender on sender.id = t.from_location_id
    join public.order_locations recipient on recipient.id = t.to_location_id
    join public.inventory_transfer_items i on i.transfer_id = t.id
    join public.inventory_nomenclature n on n.id = i.nomenclature_id
    where t.status = 'pending_receipt'
      and t.sent_at >= timestamptz '2026-12-01T00:00:00+03:00'
      and not (t.created_at >= timestamptz '2026-11-01T00:00:00+03:00'
        and t.created_at < timestamptz '2026-12-01T00:00:00+03:00')
      and recipient.is_active
      and sender.name <> 'Хэппи' and recipient.name <> 'Хэппи'
    group by t.id, sender.name, recipient.name
  )
  select sl.user_id,
    left(
      'Ожидают приёмки: ' || count(*) || '. Откройте «Перемещения» → «Входящие».' ||
      chr(10) || string_agg(
        to_char(p.sent_at at time zone 'Europe/Moscow', 'DD.MM.YYYY') || ' · ' ||
        p.sender_name || ' → ' || p.recipient_name || ': ' || p.items,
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
    and permission.access_level >= 2
  where role."Name" = 'Bartender'
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
  group by sl.user_id;
$$;
