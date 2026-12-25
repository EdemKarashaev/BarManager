-- The legacy permissive policy uses order accounts, which junior bartenders lack.
-- Also allow staff assigned to either restaurant to see sent transfers.
alter policy inventory_transfers_read on public.inventory_transfers
using (
  public.can_view_inventory_transfer(from_location_id, to_location_id)
  or (
    (select public.bm_has_permission('transfers', 1))
    and status <> 'draft'
    and exists (
      select 1 from public.staff_locations sl
      where sl.user_id = (select auth.uid())
        and sl.location_id in (inventory_transfers.from_location_id, inventory_transfers.to_location_id)
    )
  )
);

-- Permissive item and history policies still require a visible parent transfer.
alter policy bm_transfers_role_read on public.inventory_transfer_items
using ((select public.bm_has_permission('transfers', 1)));

alter policy bm_transfers_role_read on public.inventory_transfer_history
using ((select public.bm_has_permission('transfers', 1)));
