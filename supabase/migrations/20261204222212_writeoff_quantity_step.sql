alter table public.bm_writeoff_rules
  add column quantity_step numeric not null default 1
  check (quantity_step > 0 and quantity_step <= 1000000 and quantity_step = round(quantity_step, 6));

create function public.bm_writeoff_admin_step(p_location uuid, p_key text, p_step numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_location is null or public.bm_writeoff_access(p_location) is distinct from 'admin' then
    raise exception 'Только для администратора' using errcode = '42501';
  end if;
  if p_step is null or not (p_step > 0 and p_step <= 1000000) or p_step <> round(p_step, 6) then
    raise exception 'Укажите положительный шаг до 1 000 000 с точностью до 6 знаков после запятой' using errcode = '22023';
  end if;

  update public.bm_writeoff_rules
  set quantity_step = p_step
  where location_id = p_location and item_key = p_key;
  if found then
    return;
  end if;

  -- A catalog item can already appear in the report without a saved rule.
  insert into public.bm_writeoff_rules(location_id, item_key, name, unit, quantity_step)
  select p_location, p_key, name, unit, p_step
  from public.bm_writeoff_catalog
  where p_key like 'c:%' and code = substring(p_key from 3)
  on conflict (location_id, item_key) do update set quantity_step = excluded.quantity_step;

  if not found then
    raise exception 'Позиция не найдена' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.bm_writeoff_admin_step(uuid, text, numeric)
  from public, anon, authenticated;
grant execute on function public.bm_writeoff_admin_step(uuid, text, numeric)
  to authenticated;
