-- Administrators choose an origin explicitly. Ordinary staff keep their assigned origin.
create or replace function public.create_admin_inventory_transfer(
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_comment text default null
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_comment text := nullif(btrim(p_comment),'');
begin
  if auth.uid() is null or not public.bm_is_admin()
     or not public.bm_has_permission('transfers',2) then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;
  if p_from_location_id is null or p_to_location_id is null
     or p_from_location_id=p_to_location_id then
    raise exception 'Выберите разные рестораны отправителя и получателя';
  end if;
  if (select count(*) from public.order_locations
      where id in (p_from_location_id,p_to_location_id) and is_active) <> 2 then
    raise exception 'Выберите действующие рестораны';
  end if;
  if char_length(v_comment)>500 then
    raise exception 'Комментарий должен быть не длиннее 500 символов';
  end if;
  insert into public.inventory_transfers
     (from_location_id,to_location_id,created_by,status,sender_comment)
  values (p_from_location_id,p_to_location_id,auth.uid(),'draft',v_comment)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_admin_inventory_transfer(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.create_admin_inventory_transfer(uuid,uuid,text) to authenticated;

-- Existing draft mutation and sender review functions rely on the user's assigned
-- restaurant. Admins may instead act on documents that they themselves created.
-- Keeping created_by check ensures admins cannot impersonate another sender.
