alter table public.bm_writeoff_rules add column is_hidden boolean not null default false;

create index bm_writeoff_hidden_rules_idx on public.bm_writeoff_rules(location_id, item_key)
where is_hidden;

-- Match the explicit row and an equivalent catalog item if it has no local row of its own.
create function bm_writeoffs_private.hidden_writeoff_keys(p_location uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select array(
    select r.item_key from public.bm_writeoff_rules r where r.location_id = p_location and r.is_hidden
    union
    select 'c:' || c.code
    from public.bm_writeoff_rules r join public.bm_writeoff_catalog c using (threshold_key)
    where r.location_id = p_location and r.is_hidden and not exists (
      select 1 from public.bm_writeoff_rules local
      where local.location_id = p_location and local.item_key = 'c:' || c.code
    )
  );
$$;

revoke execute on function bm_writeoffs_private.hidden_writeoff_keys(uuid) from public, anon;
grant execute on function bm_writeoffs_private.hidden_writeoff_keys(uuid) to authenticated;

alter policy writeoff_rules_read on public.bm_writeoff_rules using (
  public.bm_writeoff_access(location_id) is not null
  and (not is_hidden or public.bm_writeoff_access(location_id) = 'admin')
);

alter policy writeoff_days_read on public.bm_writeoff_days using (
  public.bm_writeoff_access(location_id) is not null
  and (public.bm_writeoff_access(location_id) = 'admin'
    or not (entries ?| bm_writeoffs_private.hidden_writeoff_keys(location_id)))
);

create function public.bm_writeoff_read_days(p_location uuid, p_first date, p_end date, p_pending boolean)
returns table(work_date date, status text, entries jsonb, revision integer)
language sql stable security definer set search_path = '' as $$
  with access as (
    select public.bm_writeoff_access(p_location) as role
  ), scope as (
    select role, case when role <> 'admin'
      then bm_writeoffs_private.hidden_writeoff_keys(p_location) else '{}'::text[] end as hidden
    from access where role is not null and p_location is not null
  )
  select d.work_date, d.status, d.entries - scope.hidden, d.revision
  from scope cross join public.bm_writeoff_days d
  where d.location_id = p_location
    and ((p_pending and d.status = 'pending') or (not p_pending and d.work_date >= p_first and d.work_date < p_end))
  order by case when p_pending then d.work_date end desc, d.work_date;
$$;

create function public.bm_writeoff_catalog_at(p_location uuid)
returns table(code text, name text, unit text, default_quantity numeric, threshold numeric, quantity_step numeric)
language sql stable security definer set search_path = '' as $$
  with access as (
    select public.bm_writeoff_access(p_location) as role
  ), scope as (
    select case when role <> 'admin'
      then bm_writeoffs_private.hidden_writeoff_keys(p_location) else '{}'::text[] end as hidden
    from access where role is not null and p_location is not null
  )
  select c.code, c.name, c.unit, t.default_quantity, t.threshold, coalesce(t.quantity_step, 1)
  from scope cross join public.bm_writeoff_catalog c
  left join public.bm_writeoff_thresholds t using(threshold_key)
  where not (('c:' || c.code) = any(scope.hidden))
  order by c.name, c.code;
$$;

create function public.bm_writeoff_admin_row_hidden(p_location uuid, p_key text, p_hidden boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform bm_writeoffs_private.lock_admin_rows(p_location);
  if p_hidden is null then raise exception 'Укажите видимость строки'; end if;
  update public.bm_writeoff_rules set is_hidden = p_hidden
  where location_id = p_location and item_key = p_key;
  if found then return; end if;

  insert into public.bm_writeoff_rules(location_id, item_key, name, unit, sort_order, is_hidden)
  select p_location, p_key, c.name, c.unit,
    coalesce((select max(r.sort_order) from public.bm_writeoff_rules r where r.location_id = p_location), 0) + 1,
    p_hidden
  from public.bm_writeoff_catalog c
  where 'c:' || c.code = p_key and exists (
    select 1 from public.bm_writeoff_days d where d.location_id = p_location and d.entries ? p_key
  );
  if not found then raise exception 'Строка не найдена. Обновите таблицу.'; end if;
end;
$$;

revoke execute on function public.bm_writeoff_read_days(uuid,date,date,boolean),
  public.bm_writeoff_catalog_at(uuid), public.bm_writeoff_admin_row_hidden(uuid,text,boolean) from public, anon;
grant execute on function public.bm_writeoff_read_days(uuid,date,date,boolean),
  public.bm_writeoff_catalog_at(uuid), public.bm_writeoff_admin_row_hidden(uuid,text,boolean) to authenticated;

create function bm_writeoffs_private.visible_writeoff_photo(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.bm_writeoff_days d
    cross join lateral jsonb_each(d.entries) j
    where d.location_id::text = split_part(p_name, '/', 1)
      and public.bm_writeoff_access(d.location_id) is not null
      and (public.bm_writeoff_access(d.location_id) = 'admin'
        or not (j.key = any(bm_writeoffs_private.hidden_writeoff_keys(d.location_id))))
      and j.value->>'photo' = p_name
  );
$$;
revoke execute on function bm_writeoffs_private.visible_writeoff_photo(text) from public, anon;
grant execute on function bm_writeoffs_private.visible_writeoff_photo(text) to authenticated;

alter policy writeoff_photo_read on storage.objects using (
  bucket_id = 'bar-writeoff-photos' and (
    (split_part(name, '/', 2) = (select auth.uid())::text and
      case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then public.bm_writeoff_access(split_part(name, '/', 1)::uuid) is not null else false end)
    or bm_writeoffs_private.visible_writeoff_photo(name)
  )
);

create or replace function public.bm_writeoff_save(p_location uuid, p_date date, p_entries jsonb, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  staff_role text := public.bm_writeoff_access(p_location);
  today date := (now() at time zone 'Europe/Moscow')::date;
  first_day date := today - 2;
  month_start date := date_trunc('month', today::timestamp)::date;
  hidden_keys text[] := '{}'::text[];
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
  if staff_role <> 'admin' then
    hidden_keys := bm_writeoffs_private.hidden_writeoff_keys(p_location);
  end if;
  if p_revision is not null then
    if staff_role <> 'senior' then
      raise exception 'Исправлять списания может только старший бармен';
    end if;
    if p_date is null or p_date not between month_start and today then
      raise exception 'Исправлять списания можно за прошедшие дни текущего месяца и сегодня';
    end if;
    select * into saved_day from public.bm_writeoff_days
    where location_id = p_location and work_date = p_date for update;
    if not found or saved_day.revision is distinct from p_revision then
      raise exception 'Списание изменилось. Обновите страницу.';
    end if;
  else
    if staff_role = 'senior' then
      first_day := least(first_day, month_start);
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
    if x.key = any(hidden_keys) then
      raise exception 'Одна из позиций скрыта для этого ресторана. Обновите форму.';
    end if;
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
    select clean || coalesce(jsonb_object_agg(j.key, j.value), '{}'::jsonb) into clean
    from jsonb_each(saved_day.entries) j where j.key = any(hidden_keys);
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
