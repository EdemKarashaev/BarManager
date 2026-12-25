-- Do not broaden order_locations RLS just to display transfer counterparties.
-- Return only id/name for locations related to the current employee's transfers.
create schema if not exists bar_manager_transfer_private;
revoke all on schema bar_manager_transfer_private from public, anon, authenticated;
grant usage on schema bar_manager_transfer_private to authenticated;

create function bar_manager_transfer_private.location_names()
returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  with assigned as (
    select location_id from public.staff_locations where user_id = (select auth.uid())
    union
    select location_id from public.order_user_access where user_id = (select auth.uid())
  ), related as (
    select t.from_location_id, t.to_location_id
    from public.inventory_transfers t
    where (select public.bm_has_permission('transfers', 1))
      and (t.created_by = (select auth.uid())
        or (t.status <> 'draft' and (t.from_location_id in (select location_id from assigned)
          or t.to_location_id in (select location_id from assigned))))
  )
  select l.id, l.name::text from public.order_locations l
  where (select auth.uid()) is not null
    and (select public.bm_has_permission('transfers', 1))
    and ((select public.is_inventory_admin())
      or l.id in (select location_id from assigned)
      or l.id in (select from_location_id from related union select to_location_id from related));
$$;
revoke all on function bar_manager_transfer_private.location_names() from public, anon, authenticated;
grant execute on function bar_manager_transfer_private.location_names() to authenticated;

create function public.bm_transfer_location_names()
returns table (id uuid, name text)
language sql stable security invoker set search_path = '' as $$
  select * from bar_manager_transfer_private.location_names();
$$;
revoke all on function public.bm_transfer_location_names() from public, anon, authenticated;
grant execute on function public.bm_transfer_location_names() to authenticated;
notify pgrst, 'reload schema';
