create or replace function public.bm_save_order_addresses(p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare item record;
begin
  perform bar_manager_orders_private.assert_actor();
  if public.order_is_admin() is not true then
    raise exception 'Изменять адреса может только администратор';
  end if;
  for item in select * from jsonb_to_recordset(p_changes)
    as x(id uuid, address text, previous text) order by id
  loop
    if item.address is null or length(btrim(item.address)) > 200 then
      raise exception 'Проверьте адрес (до 200 символов)';
    end if;
    update public.order_locations l set address = btrim(item.address)
      where l.id = item.id and l.is_active and coalesce(l.address,'') = item.previous;
    if not found then
      raise exception 'Список адресов изменился. Откройте раздел заново.';
    end if;
  end loop;
  return public.bm_orders_context();
end;
$$;
revoke all on function public.bm_save_order_addresses(jsonb) from public, anon;
grant execute on function public.bm_save_order_addresses(jsonb) to authenticated;
