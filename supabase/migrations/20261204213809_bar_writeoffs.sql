create schema bm_writeoffs_private;
revoke all on schema bm_writeoffs_private from public, anon, authenticated;

create table public.bm_writeoff_catalog (
  code text primary key,
  name text not null,
  unit text not null
);

create table public.bm_writeoff_rules (
  location_id uuid not null references public.order_locations(id),
  item_key text not null,
  name text not null check (length(btrim(name)) between 1 and 250),
  unit text not null default '' check (length(unit) <= 30),
  category text not null default '',
  sort_order integer not null default 999,
  default_quantity numeric check (default_quantity between 0 and 1000000),
  threshold numeric check (threshold between 0 and 1000000),
  primary key (location_id, item_key)
);

create table public.bm_writeoff_days (
  location_id uuid not null references public.order_locations(id),
  work_date date not null,
  status text not null check (status in ('pending', 'approved')),
  entries jsonb not null check (jsonb_typeof(entries) = 'object'),
  revision integer not null default 1,
  submitted_by uuid not null,
  approved_by uuid,
  updated_at timestamptz not null default now(),
  primary key (location_id, work_date)
);

create table public.bm_writeoff_alerts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  location_id uuid not null references public.order_locations(id),
  work_date date not null,
  kind text not null check (kind in ('approval', 'missing')),
  seen boolean not null default false,
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, location_id, work_date, kind)
);

create index bm_writeoff_alert_inbox on public.bm_writeoff_alerts(user_id, created_at desc)
where not seen and not resolved;

-- Permission checks use the staff assignment, with legacy order access as a fallback.
create function public.bm_writeoff_access(p_location uuid default null)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when r."Name" = 'ADMIN' then 'admin'
    when r."Name" in ('Bartender', 'JUNIOR_BARTENDER') and
      (p_location is null or
        exists (select 1 from public.staff_locations sl where sl.user_id = p.id and sl.location_id = p_location)
        or (
          not exists (select 1 from public.staff_locations sl where sl.user_id = p.id)
          and exists (select 1 from public.order_user_access a where a.user_id = p.id and a.location_id = p_location)
        )
      ) then case r."Name" when 'Bartender' then 'senior' else 'bartender' end
  end
  from public.profiles p join public.roles r on r.id = p.role_id
  join public.role_permissions rp on rp.role_id = r.id and rp.section_key = 'writeoffs' and rp.access_level >= 2
  where p.id = auth.uid();
$$;

alter table public.bm_writeoff_catalog enable row level security;
alter table public.bm_writeoff_rules enable row level security;
alter table public.bm_writeoff_days enable row level security;
alter table public.bm_writeoff_alerts enable row level security;

revoke all on public.bm_writeoff_catalog, public.bm_writeoff_rules, public.bm_writeoff_days, public.bm_writeoff_alerts
from public, anon, authenticated;
grant select on public.bm_writeoff_catalog, public.bm_writeoff_rules, public.bm_writeoff_days, public.bm_writeoff_alerts
to authenticated;
grant update (seen) on public.bm_writeoff_alerts to authenticated;

create policy writeoff_catalog_read on public.bm_writeoff_catalog for select to authenticated
using ((select public.bm_writeoff_access()) is not null);
create policy writeoff_rules_read on public.bm_writeoff_rules for select to authenticated
using (public.bm_writeoff_access(location_id) is not null);
create policy writeoff_days_read on public.bm_writeoff_days for select to authenticated
using (public.bm_writeoff_access(location_id) is not null);
create policy writeoff_alerts_read on public.bm_writeoff_alerts for select to authenticated
using (user_id = (select auth.uid()) and public.bm_writeoff_access(location_id) = 'senior');
create policy writeoff_alerts_seen on public.bm_writeoff_alerts for update to authenticated
using (user_id = (select auth.uid()) and public.bm_writeoff_access(location_id) = 'senior')
with check (user_id = (select auth.uid()) and seen);

create function public.bm_writeoff_locations()
returns table (id uuid, name text) language sql stable security definer set search_path = '' as $$
  select l.id, l.name from public.order_locations l
  where l.is_active and public.bm_writeoff_access(l.id) is not null
  order by l.name;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bar-writeoff-photos', 'bar-writeoff-photos', false, 5242880, array['image/jpeg']);

create policy writeoff_photo_upload on storage.objects for insert to authenticated
with check (
  bucket_id = 'bar-writeoff-photos' and
  name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' and
  split_part(name, '/', 2) = (select auth.uid())::text and
  case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then public.bm_writeoff_access(split_part(name, '/', 1)::uuid) is not null else false end
);
create policy writeoff_photo_read on storage.objects for select to authenticated
using (
  bucket_id = 'bar-writeoff-photos' and (
    (split_part(name, '/', 2) = (select auth.uid())::text and
      case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then public.bm_writeoff_access(split_part(name, '/', 1)::uuid) is not null else false end)
    or exists (
      select 1 from public.bm_writeoff_days d
      where d.location_id::text = split_part(objects.name, '/', 1)
      and exists (select 1 from jsonb_each(d.entries) j where j.value->>'photo' = objects.name)
    )
  )
);

create function bm_writeoffs_private.seniors(p_location uuid)
returns table (user_id uuid) language sql stable set search_path = '' as $$
  select p.id from public.profiles p join public.roles r on r.id = p.role_id
  join auth.users u on u.id = p.id
  join public.role_permissions rp on rp.role_id = r.id and rp.section_key = 'writeoffs' and rp.access_level >= 2
  where r."Name" = 'Bartender' and u.deleted_at is null and coalesce(u.banned_until <= now(), true)
  and (exists (select 1 from public.staff_locations s where s.user_id = p.id and s.location_id = p_location)
    or (not exists (select 1 from public.staff_locations s where s.user_id = p.id)
      and exists (select 1 from public.order_user_access a where a.user_id = p.id and a.location_id = p_location)));
$$;

create function bm_writeoffs_private.push_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object(
      'to', d.token,
      'title', case new.kind when 'approval' then 'Списание ждёт подтверждения' else 'Заполните списания' end,
      'body', l.name || case new.kind when 'approval'
        then ' · ' || to_char(new.work_date, 'DD.MM.YYYY')
        else ' · нет отчётов за два дня' end,
      'channelId', 'updates',
      'sound', 'default',
      'data', jsonb_build_object('type', 'staff_notification', 'event', 'writeoff')
    )
  ) from public.bm_update_devices d join public.order_locations l on l.id = new.location_id
  where d.user_id = new.user_id and d.token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$';
  return new;
exception when others then
  raise warning 'Write-off push enqueue failed (SQLSTATE %)', sqlstate;
  return new;
end;
$$;

create trigger push_writeoff_alert after insert on public.bm_writeoff_alerts
for each row execute function bm_writeoffs_private.push_alert();

create function public.bm_writeoff_submit(p_location uuid, p_date date, p_entries jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  staff_role text := public.bm_writeoff_access(p_location);
  today date := (now() at time zone 'Europe/Moscow')::date;
  next_status text := 'approved';
  clean jsonb := '{}'::jsonb;
  x record;
  rule public.bm_writeoff_rules;
  item public.bm_writeoff_catalog;
  entry_name text;
  entry_unit text;
  quantity numeric;
  reason text;
  photo_path text;
begin
  if staff_role is null or p_location is null or not exists
    (select 1 from public.order_locations where id = p_location and is_active) then
    raise exception 'Нет доступа к ресторану';
  end if;
  if p_date is null or p_date not between today - 2 and today then
    raise exception 'Выберите сегодня или один из двух предыдущих дней';
  end if;
  if jsonb_typeof(p_entries) is distinct from 'object' or
    (select count(*) from jsonb_object_keys(p_entries)) > 250 then
    raise exception 'Некорректный список позиций';
  end if;
  if staff_role = 'bartender' then
    if not exists (select 1 from bm_writeoffs_private.seniors(p_location)) then
      raise exception 'За рестораном нужно закрепить старшего бармена';
    end if;
    next_status := 'pending';
  end if;
  for x in select key, value from jsonb_each(p_entries) loop
    select * into rule from public.bm_writeoff_rules where location_id = p_location and item_key = x.key;
    if found then
      entry_name := rule.name;
      entry_unit := rule.unit;
    else
      select * into item from public.bm_writeoff_catalog where x.key like 'c:%' and code = substring(x.key from 3);
      if not found then raise exception 'Позиция не найдена в справочнике'; end if;
      entry_name := item.name;
      entry_unit := item.unit;
    end if;
    quantity := (x.value->>'quantity')::numeric;
    if quantity is null or quantity not between 0 and 1000000 then
      raise exception 'Проверьте количество для «%»', entry_name;
    end if;
    reason := left(btrim(coalesce(x.value->>'comment', '')), 2000);
    photo_path := nullif(x.value->>'photo', '');
    if photo_path is not null and not exists (
      select 1 from storage.objects o where o.bucket_id = 'bar-writeoff-photos' and o.name = photo_path
      and split_part(o.name, '/', 1) = p_location::text
      and split_part(o.name, '/', 2) = auth.uid()::text
    ) then raise exception 'Фотография для «%» не найдена', entry_name; end if;
    if quantity > rule.threshold and reason = '' and photo_path is null then
      raise exception 'Для «%» добавьте комментарий или фото', entry_name;
    end if;
    clean := clean || jsonb_build_object(x.key, jsonb_build_object(
      'name', entry_name, 'unit', entry_unit, 'quantity', quantity, 'comment', reason, 'photo', photo_path
    ));
  end loop;

  insert into public.bm_writeoff_days(location_id, work_date, status, entries, submitted_by, approved_by)
  values (p_location, p_date, next_status, clean, auth.uid(),
    case when next_status = 'approved' then auth.uid() end)
  on conflict do nothing;
  if not found then raise exception 'Списание за день уже отправлено. Обновите страницу.'; end if;

  update public.bm_writeoff_alerts set resolved = true
  where location_id = p_location and kind = 'missing' and work_date <= p_date + 1 and not resolved;
  if next_status = 'pending' then
    insert into public.bm_writeoff_alerts(user_id, location_id, work_date, kind)
    select user_id, p_location, p_date, 'approval' from bm_writeoffs_private.seniors(p_location);
  end if;
end;
$$;

create function public.bm_writeoff_approve(p_location uuid, p_date date, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.bm_writeoff_access(p_location), '') not in ('senior','admin') then
    raise exception 'Подтверждение доступно старшему бармену';
  end if;
  update public.bm_writeoff_days set status = 'approved', approved_by = auth.uid(),
    updated_at = now(), revision = revision + 1
  where location_id = p_location and work_date = p_date and status = 'pending' and revision = p_revision;
  if not found then raise exception 'Списание изменилось. Обновите страницу.'; end if;
  update public.bm_writeoff_alerts set resolved = true
  where location_id = p_location and work_date = p_date and kind = 'approval';
end;
$$;

create function public.bm_writeoff_admin_rule(
  p_location uuid, p_key text, p_name text, p_unit text, p_default numeric, p_threshold numeric
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.bm_writeoff_access(p_location) is distinct from 'admin' or p_location is null then
    raise exception 'Только для администратора';
  end if;
  if not exists (select 1 from public.bm_writeoff_rules where location_id = p_location and item_key = p_key)
    and not exists (select 1 from public.bm_writeoff_catalog where p_key like 'c:%' and code = substring(p_key from 3)) then
    raise exception 'Позиция не найдена';
  end if;
  insert into public.bm_writeoff_rules(location_id, item_key, name, unit, default_quantity, threshold)
  values (p_location, p_key, btrim(p_name), btrim(p_unit), p_default, p_threshold)
  on conflict (location_id, item_key) do update set name = excluded.name, unit = excluded.unit,
    default_quantity = excluded.default_quantity, threshold = excluded.threshold;
end;
$$;

create function public.bm_writeoff_admin_cell(
  p_location uuid, p_date date, p_revision integer, p_key text, p_quantity numeric, p_comment text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_day public.bm_writeoff_days;
  current_entry jsonb;
  entry_name text;
  entry_unit text;
  updated_entries jsonb;
begin
  if public.bm_writeoff_access(p_location) is distinct from 'admin' or p_location is null then
    raise exception 'Только для администратора';
  end if;
  if p_date is null or p_date > (now() at time zone 'Europe/Moscow')::date then
    raise exception 'Выберите прошедший день или сегодня';
  end if;
  if p_quantity is not null and p_quantity not between 0 and 1000000 then
    raise exception 'Проверьте количество';
  end if;
  select * into current_day from public.bm_writeoff_days
    where location_id = p_location and work_date = p_date for update;
  if coalesce(current_day.revision, 0) is distinct from p_revision then
    raise exception 'Списание изменилось. Обновите страницу.';
  end if;
  updated_entries := coalesce(current_day.entries, '{}'::jsonb);
  current_entry := updated_entries->p_key;
  if p_quantity is null then
    updated_entries := updated_entries - p_key;
  else
    select name, unit into entry_name, entry_unit from public.bm_writeoff_rules
      where location_id = p_location and item_key = p_key;
    if not found then
      select name, unit into entry_name, entry_unit from public.bm_writeoff_catalog where p_key like 'c:%' and code = substring(p_key from 3);
    end if;
    entry_name := coalesce(entry_name, current_entry->>'name');
    entry_unit := coalesce(entry_unit, current_entry->>'unit', '');
    if entry_name is null then raise exception 'Позиция не найдена'; end if;
    updated_entries := jsonb_set(updated_entries, array[p_key], jsonb_build_object(
      'name', entry_name, 'unit', entry_unit, 'quantity', p_quantity, 'comment', left(btrim(coalesce(p_comment,'')),2000),
      'photo', current_entry->>'photo'
    ));
  end if;
  if current_day.revision is not null then
    update public.bm_writeoff_days set entries = updated_entries, revision = revision + 1, updated_at = now()
      where location_id = p_location and work_date = p_date;
  elsif p_quantity is not null then
    insert into public.bm_writeoff_days(location_id, work_date, status, entries, submitted_by, approved_by)
      values (p_location, p_date, 'approved', updated_entries, auth.uid(), auth.uid())
      on conflict do nothing;
    if not found then raise exception 'Списание изменилось. Обновите страницу.'; end if;
    update public.bm_writeoff_alerts set resolved = true
    where location_id = p_location and kind = 'missing' and work_date <= p_date + 1 and not resolved;
  end if;
end;
$$;

revoke execute on function public.bm_writeoff_access(uuid), public.bm_writeoff_locations(),
  public.bm_writeoff_submit(uuid,date,jsonb), public.bm_writeoff_approve(uuid,date,integer),
  public.bm_writeoff_admin_rule(uuid,text,text,text,numeric,numeric),
  public.bm_writeoff_admin_cell(uuid,date,integer,text,numeric,text) from public, anon;
grant execute on function public.bm_writeoff_access(uuid), public.bm_writeoff_locations(),
  public.bm_writeoff_submit(uuid,date,jsonb), public.bm_writeoff_approve(uuid,date,integer),
  public.bm_writeoff_admin_rule(uuid,text,text,text,numeric,numeric),
  public.bm_writeoff_admin_cell(uuid,date,integer,text,numeric,text) to authenticated;

create function bm_writeoffs_private.remind_after_two_days(p_first_day date)
returns void language plpgsql set search_path = '' as $$
declare
  yesterday date := (now() at time zone 'Europe/Moscow')::date - 1;
begin
  if yesterday - 1 < p_first_day then return; end if;

  insert into public.bm_writeoff_alerts(user_id, location_id, work_date, kind)
  select s.user_id, l.id, yesterday, 'missing'
  from public.order_locations l
  cross join lateral bm_writeoffs_private.seniors(l.id) s
  where l.is_active and exists (
    select 1 from public.bm_writeoff_rules r where r.location_id = l.id and r.item_key like 't:%'
  ) and not exists (
    select 1 from public.bm_writeoff_days d where d.location_id = l.id and d.work_date between yesterday - 1 and yesterday
  ) and not exists (
    select 1 from public.bm_writeoff_alerts n
    where n.location_id = l.id and n.user_id = s.user_id and n.kind = 'missing' and not n.resolved
    and not exists (
      select 1 from public.bm_writeoff_days completed
      where completed.location_id = l.id and completed.work_date between n.work_date - 1 and yesterday
    )
  )
  on conflict do nothing;
end;
$$;
