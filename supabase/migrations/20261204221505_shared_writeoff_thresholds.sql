create function bm_writeoffs_private.threshold_key(p_name text)
returns text language sql immutable strict set search_path = '' as $$
  select case normalized.name
    when 'морс смородиновый пф' then 'морс черная смородина пф'
    when 'морс смородина пф' then 'морс черная смородина пф'
    else normalized.name
  end
  from (select replace(btrim(regexp_replace(lower(p_name), '[[:space:]]+', ' ', 'g')), 'ё', 'е') as name) normalized;
$$;

create table public.bm_writeoff_thresholds (
  threshold_key text primary key,
  name text not null,
  unit text not null,
  threshold numeric check (threshold between 0 and 1000000)
);

alter table public.bm_writeoff_thresholds enable row level security;
revoke all on public.bm_writeoff_thresholds from public, anon, authenticated;
grant select on public.bm_writeoff_thresholds to authenticated;
grant update (threshold) on public.bm_writeoff_thresholds to authenticated;

create policy shared_writeoff_threshold_read on public.bm_writeoff_thresholds for select to authenticated
using ((select public.bm_writeoff_access()) is not null);
create policy shared_writeoff_threshold_update on public.bm_writeoff_thresholds for update to authenticated
using ((select public.bm_writeoff_access()) = 'admin')
with check ((select public.bm_writeoff_access()) = 'admin');

alter table public.bm_writeoff_catalog add column threshold_key text;
update public.bm_writeoff_catalog set threshold_key = bm_writeoffs_private.threshold_key(name);

alter table public.bm_writeoff_rules add column threshold_key text;
update public.bm_writeoff_rules r set threshold_key = coalesce(
  (select c.threshold_key from public.bm_writeoff_catalog c where r.item_key = 'c:' || c.code),
  bm_writeoffs_private.threshold_key(r.name)
);

-- Preserve the existing value. If restaurants set different values before this migration,
-- start from the smallest configured threshold so that a required explanation stays required.
with products as (
  select r.threshold_key, r.name, r.unit, r.threshold, r.sort_order as display_order
  from public.bm_writeoff_rules r
  union all
  select c.threshold_key, c.name, c.unit, null::numeric, 1000
  from public.bm_writeoff_catalog c
)
insert into public.bm_writeoff_thresholds(threshold_key, name, unit, threshold)
select p.threshold_key,
  (array_agg(p.name order by p.display_order, p.name))[1],
  coalesce(min(nullif(p.unit, '')), ''),
  min(p.threshold)
from products p
group by p.threshold_key;

alter table public.bm_writeoff_catalog
  alter column threshold_key set not null,
  add constraint bm_writeoff_catalog_threshold_fk foreign key (threshold_key)
    references public.bm_writeoff_thresholds(threshold_key);

alter table public.bm_writeoff_rules
  alter column threshold_key set not null,
  add constraint bm_writeoff_rules_threshold_fk foreign key (threshold_key)
    references public.bm_writeoff_thresholds(threshold_key);
create index bm_writeoff_rules_threshold_key_idx on public.bm_writeoff_rules(threshold_key);

-- A location rename is a display change. Its rule stays attached to the original product.
-- Keep the old fields readable for clients that were installed before the shared thresholds.
create function bm_writeoffs_private.bind_threshold()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  initial_threshold numeric;
begin
  if tg_op = 'UPDATE' then
    new.threshold_key := old.threshold_key;
  else
    if tg_table_name = 'bm_writeoff_rules' then
      -- INSERT ... ON CONFLICT runs this trigger before it updates an existing rule.
      select r.threshold_key into new.threshold_key
      from public.bm_writeoff_rules r
      where r.location_id = new.location_id and r.item_key = new.item_key;
      if not found then
        initial_threshold := new.threshold;
        select c.threshold_key into new.threshold_key from public.bm_writeoff_catalog c
          where new.item_key like 'c:%' and c.code = substring(new.item_key from 3);
      end if;
    end if;
    new.threshold_key := coalesce(new.threshold_key, bm_writeoffs_private.threshold_key(new.name));
    insert into public.bm_writeoff_thresholds as t(threshold_key, name, unit, threshold)
    values (new.threshold_key, new.name, new.unit, initial_threshold)
    on conflict (threshold_key) do update set threshold = excluded.threshold
    where t.threshold is null and excluded.threshold is not null;
  end if;
  if tg_table_name = 'bm_writeoff_rules' then
    select t.threshold into new.threshold from public.bm_writeoff_thresholds t
      where t.threshold_key = new.threshold_key;
  end if;
  return new;
end;
$$;

create trigger writeoff_catalog_bind_threshold
before insert or update on public.bm_writeoff_catalog
for each row execute function bm_writeoffs_private.bind_threshold();
create trigger writeoff_rules_bind_threshold
before insert or update on public.bm_writeoff_rules
for each row execute function bm_writeoffs_private.bind_threshold();

update public.bm_writeoff_rules r set threshold = t.threshold
from public.bm_writeoff_thresholds t where t.threshold_key = r.threshold_key
and r.threshold is distinct from t.threshold;

create function bm_writeoffs_private.update_legacy_thresholds()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.bm_writeoff_rules r set threshold = new.threshold
  where r.threshold_key = new.threshold_key and r.threshold is distinct from new.threshold;
  return new;
end;
$$;

create trigger shared_writeoff_threshold_updated
after update of threshold on public.bm_writeoff_thresholds
for each row when (new.threshold is distinct from old.threshold)
execute function bm_writeoffs_private.update_legacy_thresholds();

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

create or replace function public.bm_writeoff_admin_rule(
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
  insert into public.bm_writeoff_rules(location_id, item_key, name, unit, default_quantity)
  values (p_location, p_key, btrim(p_name), btrim(p_unit), p_default)
  on conflict (location_id, item_key) do update set name = excluded.name, unit = excluded.unit,
    default_quantity = excluded.default_quantity;
end;
$$;
