alter table public.bm_writeoff_rules
  add column is_active boolean not null default true,
  add column show_daily boolean not null default false;

create function bm_writeoffs_private.lock_admin_rows(p_location uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if p_location is null or public.bm_writeoff_access(p_location) is distinct from 'admin' then
    raise exception 'Управлять строками может только администратор';
  end if;
  if not exists (select 1 from public.order_locations where id = p_location and is_active) then
    raise exception 'Ресторан не найден';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('bm_writeoff_rows:' || p_location::text, 0));
end;
$$;

-- Keep catalog positions entered by bartenders in the restaurant's editable row list.
with positions as (
  select distinct d.location_id, c.code, c.name, c.unit
  from public.bm_writeoff_days d
  cross join lateral jsonb_object_keys(d.entries) as entry(key)
  join public.bm_writeoff_catalog c on entry.key = 'c:' || c.code
  where not exists (select 1 from public.bm_writeoff_rules r
    where r.location_id = d.location_id and r.item_key = entry.key)
)
insert into public.bm_writeoff_rules(location_id, item_key, name, unit, sort_order)
select p.location_id, 'c:' || p.code, p.name, p.unit,
  coalesce((select max(r.sort_order) from public.bm_writeoff_rules r where r.location_id = p.location_id), 0)
    + row_number() over (partition by p.location_id order by p.name, p.code)
from positions p
on conflict do nothing;

create function public.bm_writeoff_admin_add_row(p_location uuid, p_code text, p_name text, p_unit text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  item_key text;
  name text;
  unit text;
  next_order integer;
begin
  perform bm_writeoffs_private.lock_admin_rows(p_location);
  if p_code is not null then
    select c.name, c.unit into name, unit from public.bm_writeoff_catalog c where c.code = p_code;
    if not found then raise exception 'Позиция не найдена в инвенте'; end if;
    item_key := 'c:' || p_code;
  else
    name := btrim(p_name);
    unit := coalesce(btrim(p_unit), '');
    if coalesce(length(name), 0) not between 1 and 250 or length(unit) > 30 then
      raise exception 'Проверьте название и единицу измерения';
    end if;
    item_key := 't:' || gen_random_uuid()::text;
  end if;
  select coalesce(max(r.sort_order), 0) + 1 into next_order from public.bm_writeoff_rules r
    where r.location_id = p_location and r.is_active;

  insert into public.bm_writeoff_rules as r(location_id, item_key, name, unit, sort_order, show_daily)
  values (p_location, item_key, name, unit, next_order, true)
  on conflict on constraint bm_writeoff_rules_pkey do update
    set is_active = true, show_daily = true, sort_order = excluded.sort_order
    where not r.is_active or not r.show_daily;
  if not found then raise exception 'Эта позиция уже есть в ежедневном списке'; end if;
end;
$$;

create function public.bm_writeoff_admin_row_active(p_location uuid, p_key text, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  next_order integer;
begin
  perform bm_writeoffs_private.lock_admin_rows(p_location);
  if p_active is null then raise exception 'Укажите действие'; end if;
  select coalesce(max(r.sort_order), 0) + 1 into next_order from public.bm_writeoff_rules r
    where r.location_id = p_location and r.is_active;

  update public.bm_writeoff_rules r set is_active = p_active,
    sort_order = case when p_active then next_order else r.sort_order end
  where r.location_id = p_location and r.item_key = p_key and r.is_active is distinct from p_active;
  if not found then raise exception 'Строка изменилась. Обновите список.'; end if;
end;
$$;

create function public.bm_writeoff_admin_row_order(p_location uuid, p_expected text[], p_order text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_order text[];
begin
  perform bm_writeoffs_private.lock_admin_rows(p_location);
  select coalesce(array_agg(r.item_key order by r.sort_order, r.name, r.item_key), '{}'::text[])
  into current_order from public.bm_writeoff_rules r where r.location_id = p_location and r.is_active;
  if current_order is distinct from p_expected then
    raise exception 'Список строк изменился. Обновите таблицу.';
  end if;
  if p_order is null or cardinality(p_order) <> cardinality(current_order)
    or not (p_order @> current_order and p_order <@ current_order) then
    raise exception 'Новый порядок должен содержать все рабочие строки';
  end if;
  update public.bm_writeoff_rules r set sort_order = ordered.position
  from unnest(p_order) with ordinality as ordered(item_key, position)
  where r.location_id = p_location and r.item_key = ordered.item_key and r.is_active
    and r.sort_order is distinct from ordered.position;
end;
$$;

revoke execute on function public.bm_writeoff_admin_add_row(uuid,text,text,text),
  public.bm_writeoff_admin_row_active(uuid,text,boolean),
  public.bm_writeoff_admin_row_order(uuid,text[],text[]) from public, anon;
grant execute on function public.bm_writeoff_admin_add_row(uuid,text,text,text),
  public.bm_writeoff_admin_row_active(uuid,text,boolean),
  public.bm_writeoff_admin_row_order(uuid,text[],text[]) to authenticated;

create or replace function public.bm_writeoff_save(p_location uuid, p_date date, p_entries jsonb, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  staff_role text := public.bm_writeoff_access(p_location);
  today date := (now() at time zone 'Europe/Moscow')::date;
  first_day date := today - 2;
  saved_day public.bm_writeoff_days;
  saved_entry jsonb;
  next_status text := 'approved';
  clean jsonb := '{}'::jsonb;
  x record;
  rule public.bm_writeoff_rules;
  item public.bm_writeoff_catalog;
  entry_name text;
  entry_unit text;
  quantity numeric;
  product_key text;
  shared_threshold numeric;
  reason text;
  photo_path text;
begin
  if staff_role is null or p_location is null or not exists
    (select 1 from public.order_locations where id = p_location and is_active) then
    raise exception 'Нет доступа к ресторану';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('bm_writeoff_rows:' || p_location::text, 0));
  if p_revision is not null then
    if staff_role <> 'senior' then
      raise exception 'Исправлять списания может только старший бармен';
    end if;
    if p_date is null or p_date not between today - 1 and today then
      raise exception 'Исправлять списания можно за сегодня и вчера';
    end if;
    select * into saved_day from public.bm_writeoff_days
    where location_id = p_location and work_date = p_date for update;
    if not found or saved_day.revision is distinct from p_revision then
      raise exception 'Списание изменилось. Обновите страницу.';
    end if;
  else
    if staff_role = 'senior' then
      first_day := least(first_day, today - (extract(day from today)::integer - 1));
    end if;
    if p_date is null or p_date not between first_day and today then
      raise exception 'Дата списания вне доступного периода';
    end if;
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
    saved_entry := saved_day.entries->x.key;
    select * into rule from public.bm_writeoff_rules where location_id = p_location and item_key = x.key;
    if found then
      if not rule.is_active and saved_entry is null then
        raise exception 'Позиция «%» убрана из рабочего списка. Обновите форму.', rule.name;
      end if;
      entry_name := rule.name;
      entry_unit := rule.unit;
      product_key := rule.threshold_key;
    else
      select * into item from public.bm_writeoff_catalog where x.key like 'c:%' and code = substring(x.key from 3);
      if found then
        entry_name := item.name;
        entry_unit := item.unit;
        product_key := item.threshold_key;
      elsif saved_entry is not null then
        entry_name := saved_entry->>'name';
        entry_unit := saved_entry->>'unit';
        product_key := null;
      else
        raise exception 'Позиция не найдена в справочнике';
      end if;
    end if;
    quantity := (x.value->>'quantity')::numeric;
    if quantity is null or quantity not between 0 and 1000000 then
      raise exception 'Проверьте количество для «%»', entry_name;
    end if;
    reason := left(btrim(coalesce(x.value->>'comment', '')), 2000);
    photo_path := nullif(x.value->>'photo', '');
    if photo_path is not null and photo_path is distinct from (saved_entry->>'photo') and not exists (
      select 1 from storage.objects o where o.bucket_id = 'bar-writeoff-photos' and o.name = photo_path
      and split_part(o.name, '/', 1) = p_location::text
      and split_part(o.name, '/', 2) = auth.uid()::text
    ) then raise exception 'Фотография для «%» не найдена', entry_name; end if;
    select t.threshold into shared_threshold from public.bm_writeoff_thresholds t
      where t.threshold_key = product_key;
    if quantity > shared_threshold and reason = '' and photo_path is null
      and not coalesce(quantity = (saved_entry->>'quantity')::numeric
        and coalesce(saved_entry->>'comment', '') = '' and saved_entry->>'photo' is null, false) then
      raise exception 'Для «%» добавьте комментарий или фото', entry_name;
    end if;
    clean := clean || jsonb_build_object(x.key, jsonb_build_object(
      'name', entry_name, 'unit', entry_unit, 'quantity', quantity, 'comment', reason, 'photo', photo_path
    ));
  end loop;

  insert into public.bm_writeoff_rules(location_id, item_key, name, unit, sort_order)
  select p_location, entry.key, c.name, c.unit,
    coalesce((select max(r.sort_order) from public.bm_writeoff_rules r
      where r.location_id = p_location and r.is_active), 0)
      + row_number() over (order by c.name, c.code)
  from jsonb_object_keys(clean) as entry(key)
  join public.bm_writeoff_catalog c on entry.key = 'c:' || c.code
  where not exists (select 1 from public.bm_writeoff_rules r
    where r.location_id = p_location and r.item_key = entry.key)
  on conflict do nothing;

  if p_revision is not null then
    update public.bm_writeoff_days set entries = clean, revision = revision + 1, updated_at = now()
    where location_id = p_location and work_date = p_date;
    return;
  end if;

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
