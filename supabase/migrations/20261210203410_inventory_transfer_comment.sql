alter table public.inventory_transfers
  add column sender_comment text,
  add constraint inventory_transfers_sender_comment_length
    check (char_length(sender_comment) <= 500);

create function public.create_inventory_transfer_with_comment(
  p_to_location_id uuid,
  p_comment text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  transfer_id uuid;
  clean_comment text := nullif(btrim(p_comment), '');
begin
  if char_length(clean_comment) > 500 then
    raise exception 'Комментарий должен быть не длиннее 500 символов'
      using errcode = '22023';
  end if;

  transfer_id := public.create_inventory_transfer(p_to_location_id);

  update public.inventory_transfers
    set sender_comment = clean_comment
    where id = transfer_id;

  return transfer_id;
end;
$$;

revoke all on function public.create_inventory_transfer_with_comment(uuid, text)
  from public, anon, authenticated;
grant execute on function public.create_inventory_transfer_with_comment(uuid, text)
  to authenticated;
