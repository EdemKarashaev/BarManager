alter table public.bm_writeoff_thresholds
  add column default_quantity numeric check (default_quantity between 0 and 1000000),
  add column quantity_step numeric not null default 1 check (quantity_step > 0 and quantity_step <= 1000000);

-- Keep a consistently configured quantity, or the most common value if locations differed.
with previous_values as (
  select r.threshold_key, r.default_quantity, count(*) as occurrences
  from public.bm_writeoff_rules r
  where r.default_quantity is not null and r.is_active
  group by r.threshold_key, r.default_quantity
),
selected as (
  select distinct on (threshold_key) threshold_key, default_quantity
  from previous_values order by threshold_key, occurrences desc, default_quantity
)
update public.bm_writeoff_thresholds t set default_quantity = s.default_quantity
from selected s where t.threshold_key = s.threshold_key;

update public.bm_writeoff_thresholds
set quantity_step = 0.1 where lower(btrim(unit)) in ('л','кг');

grant update (default_quantity, quantity_step) on public.bm_writeoff_thresholds to authenticated;

-- Keep the existing location settings readable by previously installed clients.
create or replace function bm_writeoffs_private.update_legacy_thresholds()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.bm_writeoff_rules r set threshold = new.threshold, default_quantity = new.default_quantity
  where r.threshold_key = new.threshold_key and (
    r.threshold is distinct from new.threshold or r.default_quantity is distinct from new.default_quantity
  );
  return new;
end;
$$;

drop trigger shared_writeoff_threshold_updated on public.bm_writeoff_thresholds;
create trigger shared_writeoff_threshold_updated
after update of threshold, default_quantity on public.bm_writeoff_thresholds
for each row when (new.threshold is distinct from old.threshold or new.default_quantity is distinct from old.default_quantity)
execute function bm_writeoffs_private.update_legacy_thresholds();

create or replace function bm_writeoffs_private.bind_threshold()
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
    select t.threshold, t.default_quantity into new.threshold, new.default_quantity from public.bm_writeoff_thresholds t
      where t.threshold_key = new.threshold_key;
  end if;
  return new;
end;
$$;

update public.bm_writeoff_rules r set default_quantity = t.default_quantity
from public.bm_writeoff_thresholds t where t.threshold_key = r.threshold_key
and r.default_quantity is distinct from t.default_quantity;
