create or replace function public.bm_orders_product_rename(
  p_id uuid,
  p_previous_name text,
  p_name text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  new_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  current_name text;
  current_supplier uuid;
begin
  if auth.uid() is null or not public.order_is_admin() then
    raise exception 'Только для администратора';
  end if;
  if new_name is null or char_length(new_name) not between 1 and 250 then
    raise exception 'Укажите корректное название товара';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(771027, 1);
  select p.name, p.supplier_id
    into current_name, current_supplier
    from public.order_products p
    where p.id = p_id
    for update;
  if not found then
    raise exception 'Товар не найден';
  end if;
  if current_name = new_name then
    return current_name;
  end if;
  if current_name is distinct from p_previous_name then
    raise exception 'Название уже изменилось. Обновите каталог и повторите.';
  end if;
  if exists (
    select 1
    from public.order_products p
    where p.id <> p_id
      and p.supplier_id is not distinct from current_supplier
      and lower(trim(p.name)) = lower(new_name)
  ) then
    raise exception 'Такой товар у поставщика уже существует';
  end if;

  update public.order_products
    set name = new_name, updated_at = now()
    where id = p_id
    returning name into new_name;
  return new_name;
end;
$function$;

revoke all on function public.bm_orders_product_rename(uuid, text, text) from public, anon, authenticated;
grant execute on function public.bm_orders_product_rename(uuid, text, text) to authenticated;
