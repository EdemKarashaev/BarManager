-- Keep read-only transfer access scoped to the employee's assigned restaurants.
alter policy bm_transfers_role_read on public.inventory_transfers
using (
  (select public.bm_has_permission('transfers', 2))
  or (
    (select public.bm_has_permission('transfers', 1))
    and status <> 'draft'
    and exists (
      select 1 from public.staff_locations sl
      where sl.user_id = (select auth.uid())
        and sl.location_id in (from_location_id, to_location_id)
    )
  )
);

-- The existing policies for items and history already follow the visible parent.
alter policy bm_transfers_role_read on public.inventory_transfer_items
using ((select public.bm_has_permission('transfers', 2)));
alter policy bm_transfers_role_read on public.inventory_transfer_history
using ((select public.bm_has_permission('transfers', 2)));

insert into public.role_permissions (role_id, section_key, access_level)
select id, 'transfers', 1
from public.roles
where "Name" = 'JUNIOR_BARTENDER'
on conflict (role_id, section_key) do update
set access_level = greatest(public.role_permissions.access_level, excluded.access_level);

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
    and t.sent_at is not null
    and t.status <> 'draft'
    and (
      (p_before_sent_at is null and p_before_item_id is null)
      or (t.sent_at, i.id) < (p_before_sent_at, p_before_item_id)
    )
  order by t.sent_at desc, i.id desc
  limit 51;
$$;


create table bar_manager_push_private.transfer_reminder_deliveries (
  reminder_day date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid not null default gen_random_uuid(),
  primary key (reminder_day, user_id)
);

revoke all on bar_manager_push_private.transfer_reminder_deliveries
from public, anon, authenticated;

create function bar_manager_push_private.pending_transfer_reminder_messages()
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
    and permission.access_level >= 1
  where role."Name" in ('Bartender', 'JUNIOR_BARTENDER')
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
  group by sl.user_id;
$$;

revoke all on function bar_manager_push_private.pending_transfer_reminder_messages()
from public, anon, authenticated;

create function bar_manager_push_private.send_pending_transfer_reminders()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  moscow_day date := (statement_timestamp() at time zone 'Europe/Moscow')::date;
  reminder_title constant text := 'Перемещения ожидают приёмки';
  sent_count integer;
begin
  with messages as materialized (
    select * from bar_manager_push_private.pending_transfer_reminder_messages()
  ), deliveries as (
    insert into bar_manager_push_private.transfer_reminder_deliveries (reminder_day, user_id)
    select moscow_day, m.user_id from messages m
    on conflict (reminder_day, user_id) do nothing
    returning batch_id, user_id
  ), batches as (
    insert into bar_manager_push_private.staff_announcement_batches (id, recipient_id, title, message, recipient_count)
    select d.batch_id, d.user_id, reminder_title, m.message, 1
    from deliveries d join messages m on m.user_id = d.user_id
    returning id, recipient_id, title, message
  )
  insert into public.bm_staff_announcements (batch_id, user_id, title, message)
  select b.id, b.recipient_id, b.title, b.message from batches b;

  get diagnostics sent_count = row_count;

  -- Only freshly created reminders get a phone push; browser push uses the inbox trigger.
  if sent_count > 0 then
    begin
      perform net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
        body := jsonb_build_array(jsonb_build_object(
          'to', device.token,
          'title', 'Bar Manager',
          'body', reminder_title,
          'sound', 'default',
          'channelId', 'admin-events',
          'priority', 'high',
          'expiration', extract(epoch from ((moscow_day + time '12:00') at time zone 'Europe/Moscow'))::bigint,
          'data', jsonb_build_object('type', 'staff_notification')
        )),
        timeout_milliseconds := 5000
      )
      from bar_manager_push_private.transfer_reminder_deliveries d
      join public.bm_staff_announcements a on a.batch_id = d.batch_id and a.user_id = d.user_id
      join public.bm_update_devices device on device.user_id = d.user_id
      where d.reminder_day = moscow_day
        and a.created_at = now()
        and device.token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$';
    exception when others then
      raise warning 'Transfer reminder push enqueue failed (SQLSTATE %)', sqlstate;
    end;
  end if;

  return sent_count;
end;
$$;

revoke all on function bar_manager_push_private.send_pending_transfer_reminders()
from public, anon, authenticated;

-- pg_cron uses GMT in this project. 07:00 GMT is 10:00 Moscow time.
select cron.schedule(
  'bm-transfers-morning-reminders',
  '0 7 * * *',
  'select bar_manager_push_private.send_pending_transfer_reminders()'
);
