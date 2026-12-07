create function bm_writeoffs_private.threshold_key(p_name text, p_unit text)
returns text language sql immutable strict set search_path = '' as $$
  select jsonb_build_array(
    case normalized.name
      when 'морс смородиновый пф' then 'морс черная смородина пф'
      when 'морс смородина пф' then 'морс черная смородина пф'
      else normalized.name
    end, lower(btrim(p_unit))
  )::text
  from (select replace(btrim(regexp_replace(lower(p_name), '[[:space:]]+', ' ', 'g')), 'ё', 'е') as name) normalized;
$$;

create table public.bm_writeoff_thresholds (
  threshold_key text primary key,
  name text not null,
  unit text not null,
  quantity_step numeric not null default 1
    check (quantity_step > 0 and quantity_step <= 1000000 and quantity_step = round(quantity_step, 6)),
  default_quantity numeric check (default_quantity between 0 and 1000000),
  threshold numeric check (threshold between 0 and 1000000)
);

alter table public.bm_writeoff_thresholds enable row level security;
revoke all on public.bm_writeoff_thresholds from public, anon, authenticated;
grant select on public.bm_writeoff_thresholds to authenticated;
grant update (quantity_step, default_quantity, threshold) on public.bm_writeoff_thresholds to authenticated;

create policy shared_writeoff_settings_read on public.bm_writeoff_thresholds for select to authenticated
using ((select public.bm_writeoff_access()) is not null);
create policy shared_writeoff_settings_update on public.bm_writeoff_thresholds for update to authenticated
using ((select public.bm_writeoff_access()) = 'admin')
with check ((select public.bm_writeoff_access()) = 'admin');

alter table public.bm_writeoff_catalog add column threshold_key text;
update public.bm_writeoff_catalog set threshold_key = bm_writeoffs_private.threshold_key(name, unit);

alter table public.bm_writeoff_rules add column threshold_key text;
update public.bm_writeoff_rules r set threshold_key = coalesce(
  (select c.threshold_key from public.bm_writeoff_catalog c where r.item_key = 'c:' || c.code),
  bm_writeoffs_private.threshold_key(r.name, r.unit)
);

-- Prefer configured values over empty/default values, and the first active restaurant on ties.
with candidates as (
  select r.threshold_key, r.name, r.unit, r.quantity_step, r.default_quantity, r.threshold,
    l.is_active, l.name as location_name, l.id as location_id, r.item_key
  from public.bm_writeoff_rules r join public.order_locations l on l.id = r.location_id
  union all
  select c.threshold_key, c.name, c.unit, 1, null, null, false, null, null, c.code
  from public.bm_writeoff_catalog c
)
insert into public.bm_writeoff_thresholds(threshold_key, name, unit, quantity_step, default_quantity, threshold)
select threshold_key,
  (array_agg(name order by is_active desc, location_name, location_id, item_key))[1],
  (array_agg(unit order by is_active desc, location_name, location_id, item_key))[1],
  coalesce((array_agg(quantity_step order by is_active desc, location_name, location_id, item_key)
    filter (where quantity_step <> 1))[1], 1),
  (array_agg(default_quantity order by is_active desc, location_name, location_id, item_key)
    filter (where default_quantity is not null))[1],
  (array_agg(threshold order by is_active desc, location_name, location_id, item_key)
    filter (where threshold is not null))[1]
from candidates group by threshold_key;

alter table public.bm_writeoff_catalog
  alter column threshold_key set not null,
  add constraint bm_writeoff_catalog_threshold_fk foreign key (threshold_key)
    references public.bm_writeoff_thresholds(threshold_key);
alter table public.bm_writeoff_rules
  alter column threshold_key set not null,
  add constraint bm_writeoff_rules_threshold_fk foreign key (threshold_key)
    references public.bm_writeoff_thresholds(threshold_key);
create index bm_writeoff_rules_threshold_key_idx on public.bm_writeoff_rules(threshold_key);
create index bm_writeoff_catalog_threshold_key_idx on public.bm_writeoff_catalog(threshold_key);

update public.bm_writeoff_rules r
set threshold = s.threshold, quantity_step = s.quantity_step, default_quantity = s.default_quantity
from public.bm_writeoff_thresholds s
where r.threshold_key = s.threshold_key
  and (r.threshold, r.quantity_step, r.default_quantity) is distinct from
      (s.threshold, s.quantity_step, s.default_quantity);

create function bm_writeoffs_private.bind_writeoff_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.threshold_key := old.threshold_key;
    return new;
  end if;

  if tg_table_name = 'bm_writeoff_rules' then
    select r.threshold_key into new.threshold_key from public.bm_writeoff_rules r
    where r.location_id = new.location_id and r.item_key = new.item_key;
    if new.threshold_key is null then
      select c.threshold_key into new.threshold_key from public.bm_writeoff_catalog c
      where new.item_key = 'c:' || c.code;
    end if;
  end if;

  new.threshold_key := coalesce(new.threshold_key, bm_writeoffs_private.threshold_key(new.name, new.unit));
  insert into public.bm_writeoff_thresholds(threshold_key, name, unit)
  values (new.threshold_key, new.name, new.unit) on conflict do nothing;

  if tg_table_name = 'bm_writeoff_rules' then
    select s.quantity_step, s.default_quantity, s.threshold into new.quantity_step, new.default_quantity, new.threshold
    from public.bm_writeoff_thresholds s where s.threshold_key = new.threshold_key for share;
  end if;
  return new;
end;
$$;

create trigger writeoff_catalog_bind_settings
before insert or update on public.bm_writeoff_catalog
for each row execute function bm_writeoffs_private.bind_writeoff_settings();
create trigger writeoff_rules_bind_settings
before insert or update on public.bm_writeoff_rules
for each row execute function bm_writeoffs_private.bind_writeoff_settings();

create function bm_writeoffs_private.sync_writeoff_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.bm_writeoff_rules r
  set threshold = new.threshold, default_quantity = new.default_quantity, quantity_step = new.quantity_step
  where r.threshold_key = new.threshold_key
    and (r.threshold, r.default_quantity, r.quantity_step) is distinct from
        (new.threshold, new.default_quantity, new.quantity_step);
  return new;
end;
$$;

create trigger shared_writeoff_settings_updated
after update of threshold, default_quantity, quantity_step on public.bm_writeoff_thresholds
for each row when ((new.threshold, new.default_quantity, new.quantity_step) is distinct from
                   (old.threshold, old.default_quantity, old.quantity_step))
execute function bm_writeoffs_private.sync_writeoff_settings();

create function public.bm_writeoff_shared_rows()
returns setof public.bm_writeoff_thresholds
language sql stable security invoker set search_path = '' as $$
  select s.* from public.bm_writeoff_thresholds s
  where (select public.bm_writeoff_access()) = 'admin'
    and exists (select 1 from public.bm_writeoff_rules r where r.threshold_key = s.threshold_key)
  order by s.name, s.threshold_key;
$$;

create function public.bm_writeoff_admin_item(p_location uuid, p_key text, p_name text, p_unit text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_location is null or public.bm_writeoff_access(p_location) is distinct from 'admin' then
    raise exception 'Только для администратора' using errcode = '42501';
  end if;
  if not exists (select 1 from public.bm_writeoff_rules where location_id = p_location and item_key = p_key)
    and not exists (select 1 from public.bm_writeoff_catalog where p_key = 'c:' || code) then
    raise exception 'Позиция не найдена' using errcode = '22023';
  end if;
  insert into public.bm_writeoff_rules(location_id, item_key, name, unit)
  values (p_location, p_key, btrim(p_name), btrim(p_unit))
  on conflict (location_id, item_key) do update set name = excluded.name, unit = excluded.unit;
end;
$$;

revoke all on function public.bm_writeoff_admin_item(uuid,text,text,text), public.bm_writeoff_shared_rows()
from public, anon, authenticated;
grant execute on function public.bm_writeoff_admin_item(uuid,text,text,text), public.bm_writeoff_shared_rows()
to authenticated;

-- Keep the existing RPCs compatible with already installed versions.
create or replace function public.bm_writeoff_admin_rule(
  p_location uuid, p_key text, p_name text, p_unit text, p_default numeric, p_threshold numeric
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_location is null or public.bm_writeoff_access(p_location) is distinct from 'admin' then
    raise exception 'Только для администратора' using errcode = '42501';
  end if;
  update public.bm_writeoff_thresholds set default_quantity = p_default, threshold = p_threshold
  where threshold_key = coalesce(
    (select r.threshold_key from public.bm_writeoff_rules r where r.location_id = p_location and r.item_key = p_key),
    (select c.threshold_key from public.bm_writeoff_catalog c where p_key = 'c:' || c.code)
  );
  perform public.bm_writeoff_admin_item(p_location, p_key, p_name, p_unit);
end;
$$;

create or replace function public.bm_writeoff_admin_step(p_location uuid, p_key text, p_step numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_location is null or public.bm_writeoff_access(p_location) is distinct from 'admin' then
    raise exception 'Только для администратора' using errcode = '42501';
  end if;
  if p_step is null or not (p_step > 0 and p_step <= 1000000) or p_step <> round(p_step, 6) then
    raise exception 'Укажите положительный шаг до 1 000 000 с точностью до 6 знаков после запятой' using errcode = '22023';
  end if;
  update public.bm_writeoff_thresholds set quantity_step = p_step
  where threshold_key = coalesce(
    (select r.threshold_key from public.bm_writeoff_rules r where r.location_id = p_location and r.item_key = p_key),
    (select c.threshold_key from public.bm_writeoff_catalog c where p_key = 'c:' || c.code)
  );
  if not found then
    raise exception 'Позиция не найдена' using errcode = '22023';
  end if;
  insert into public.bm_writeoff_rules(location_id, item_key, name, unit)
  select p_location, p_key, c.name, c.unit from public.bm_writeoff_catalog c
  where p_key = 'c:' || c.code
    and not exists (select 1 from public.bm_writeoff_rules r where r.location_id = p_location and r.item_key = p_key)
  on conflict (location_id, item_key) do nothing;
end;
$$;

create or replace function public.bm_writeoff_submit(p_location uuid, p_date date, p_entries jsonb)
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
  product_key text;
  shared_threshold numeric;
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
      product_key := rule.threshold_key;
    else
      select * into item from public.bm_writeoff_catalog where x.key like 'c:%' and code = substring(x.key from 3);
      if not found then raise exception 'Позиция не найдена в справочнике'; end if;
      entry_name := item.name;
      entry_unit := item.unit;
      product_key := item.threshold_key;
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
    select t.threshold into shared_threshold from public.bm_writeoff_thresholds t
      where t.threshold_key = product_key;
    if quantity > shared_threshold and reason = '' and photo_path is null then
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

