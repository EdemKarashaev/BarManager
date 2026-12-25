-- The transfer read policy already limits level 1 to assigned locations.
insert into public.role_permissions (role_id, section_key, access_level)
select id, 'transfers', 1
from public.roles
where "Name" = 'JUNIOR_BARTENDER'
on conflict (role_id, section_key) do update
set access_level = greatest(public.role_permissions.access_level, excluded.access_level);

-- Recompute recipients from outstanding transfers on every daily run.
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
