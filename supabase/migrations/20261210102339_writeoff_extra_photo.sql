create or replace function public.bm_writeoff_save(p_location uuid, p_date date, p_entries jsonb, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  staff_role text := public.bm_writeoff_access(p_location);
  today date := (now() at time zone 'Europe/Moscow')::date;
  first_day date := today - 2;
  month_start date := date_trunc('month', today::timestamp)::date;
  hidden_keys text[];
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
  shared_default numeric;
  reason text;
  photo_path text;
begin
  if staff_role is null or p_location is null or not exists
    (select 1 from public.order_locations where id = p_location and is_active) then
    raise exception 'Нет доступа к ресторану';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('bm_writeoff_rows:' || p_location::text, 0));
  hidden_keys := bm_writeoffs_private.removed_writeoff_keys(p_location);
  if staff_role <> 'admin' then
    hidden_keys := hidden_keys || bm_writeoffs_private.hidden_writeoff_keys(p_location);
  end if;
  if p_revision is not null then
    if not bm_writeoffs_private.can_rework_writeoff(staff_role, p_date) then
      raise exception 'Дата списания вне периода доработки';
    end if;
    select * into saved_day from public.bm_writeoff_days
    where location_id = p_location and work_date = p_date for update;
    if not found or saved_day.revision is distinct from p_revision then
      raise exception 'Списание изменилось. Обновите страницу.';
    end if;
    if staff_role = 'bartender' and (saved_day.status <> 'draft' or saved_day.submitted_by is distinct from auth.uid()) then
      raise exception 'Сначала верните своё списание на доработку';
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
      raise exception 'Одна из позиций больше недоступна. Обновите форму.';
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
    select t.threshold, t.default_quantity into shared_threshold, shared_default
    from public.bm_writeoff_thresholds t where t.threshold_key = product_key;
    if staff_role in ('bartender', 'senior') and photo_path is null
      and not coalesce(rule.is_active and not rule.is_hidden
        and (rule.show_daily or x.key like 't:%' or shared_default is not null), false)
      and (quantity is distinct from (saved_entry->>'quantity')::numeric
        or reason is distinct from coalesce(saved_entry->>'comment', '')
        or saved_entry->>'photo' is not null) then
      raise exception 'Прикрепите фото для «%»', entry_name;
    end if;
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
    if saved_day.status <> 'draft' then
      update public.bm_writeoff_days set entries = clean, revision = revision + 1, updated_at = now()
      where location_id = p_location and work_date = p_date;
      return;
    end if;
    update public.bm_writeoff_days set entries = clean, status = next_status,
      approved_by = case when next_status = 'approved' then auth.uid() end,
      revision = revision + 1, updated_at = now()
    where location_id = p_location and work_date = p_date;
  else
    insert into public.bm_writeoff_days(location_id, work_date, status, entries, submitted_by, approved_by)
    values (p_location, p_date, next_status, clean, auth.uid(),
      case when next_status = 'approved' then auth.uid() end)
    on conflict do nothing;
    if not found then raise exception 'Списание за день уже отправлено. Обновите страницу.'; end if;
  end if;

  update public.bm_writeoff_alerts set resolved = true
  where location_id = p_location and kind = 'missing' and work_date <= p_date + 1 and not resolved;
  if next_status = 'pending' then
    insert into public.bm_writeoff_alerts(user_id, location_id, work_date, kind)
    select user_id, p_location, p_date, 'approval' from bm_writeoffs_private.seniors(p_location)
    on conflict (user_id, location_id, work_date, kind)
    do update set seen = false, resolved = false, created_at = now()
    where bm_writeoff_alerts.resolved;
  end if;
end;
$$;
