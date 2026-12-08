create or replace function public.bm_orders_product_archive(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or public.order_is_admin() is not true then
    raise exception 'Только для администратора' using errcode = '42501';
  end if;

  update public.order_products
    set is_active = false, updated_at = now()
    where id = p_id and is_active;
end;
$function$;

revoke all on function public.bm_orders_product_archive(uuid) from public, anon, authenticated;
grant execute on function public.bm_orders_product_archive(uuid) to authenticated;
