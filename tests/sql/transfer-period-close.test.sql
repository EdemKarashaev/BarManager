-- Run in a new disposable PostgreSQL database only.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create function public.is_inventory_admin() returns boolean language sql stable as $$ select true $$;
create function public.bm_has_permission(text,integer) returns boolean language sql stable as $$ select true $$;
create table public.order_locations(id uuid primary key,name text not null);
create table public.inventory_transfers(
  id uuid primary key, from_location_id uuid references public.order_locations,
  to_location_id uuid references public.order_locations, status text not null,
  sent_at timestamptz, archived_at timestamptz, archive_id uuid,
  constraint inventory_transfer_archive_consistency check ((archived_at is null and archive_id is null) or (archived_at is not null and archive_id is not null))
);
create table public.inventory_transfer_items(id uuid primary key,transfer_id uuid references public.inventory_transfers,
  sent_quantity numeric not null,received_quantity numeric, nomenclature_id uuid);
create table public.inventory_nomenclature(id uuid primary key,name text,unit text);
create table public.inventory_transfer_history(transfer_id uuid, action text, details jsonb);
create table public.staff_locations(user_id uuid,location_id uuid);
grant usage on schema public to service_role;
grant select,insert,update on public.inventory_transfers,public.inventory_transfer_items,public.order_locations to service_role;
\ir ../../supabase/migrations/20261228094115_transfer_sheet_refresh.sql
\ir ../../supabase/migrations/20261228095738_transfer_summary_archive.sql
\ir ../../supabase/migrations/20261228141508_transfer_download_snapshots_server.sql
\ir ../../supabase/migrations/20261228204405_transfer_close_period_request.sql
\ir ../../supabase/migrations/20261228215433_transfer_report_archive_all_statuses.sql
create trigger guard_archived_inventory_transfer before update or delete on public.inventory_transfers
for each row execute function public.guard_archived_inventory_transfer();

insert into auth.users values ('11111111-2222-3333-4444-555555555555');
insert into public.order_locations values
('00000000-0000-0000-0000-000000000001','Фьюче'),
('00000000-0000-0000-0000-000000000002','Победа');
insert into public.inventory_transfers(id,from_location_id,to_location_id,status,sent_at) values
('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','completed','2026-12-27 21:00:00+03'),
('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','pending_receipt','2026-11-25 12:00:00+03'),
('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','completed','2026-12-28 00:00:00+03'),
('00000000-0000-0000-0000-000000000014','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','pending_receipt','2026-12-27 21:00:00+03');
insert into public.inventory_transfer_items(id,transfer_id,sent_quantity,received_quantity) values
('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011',2,2),
('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000012',3,null),
('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000013',4,4),
('00000000-0000-0000-0000-000000000024','00000000-0000-0000-0000-000000000014',5,null);
set role service_role;
do $$
declare admin uuid:='11111111-2222-3333-4444-555555555555';
  rev text:=repeat('a',64);
  item uuid:='00000000-0000-0000-0000-000000000021';
  pending_item uuid:='00000000-0000-0000-0000-000000000024';
  snap uuid; j uuid; response jsonb; archive uuid; expected_file text:='UEsDBA==';
  plan jsonb;
begin
  insert into public.transfer_download_snapshots(created_by,filename,file_base64,file_sha256,source_snapshot,sheet_revision)
  values(admin,'native.xlsx',expected_file,rev,public.transfer_archive_snapshot(),rev) returning id into snap;
  j:=public.request_transfer_period_close(admin,snap,'2026-12-28','2027-01-31');
  if public.request_transfer_period_close(admin,snap,'2026-12-28','2027-01-31')<>j then raise exception 'request not idempotent'; end if;
  response:=public.claim_transfer_period_close();
  if response->>'id'<>j::text then raise exception 'claim mismatch'; end if;
  plan:=jsonb_build_object('archiveItemIds',jsonb_build_array(item,pending_item),'requests','[]'::jsonb);
  begin
    perform public.prepare_transfer_period_close(j,repeat('b',64),array[item,pending_item],plan,'backup');
    raise exception 'incorrect revision accepted' using errcode='XX000';
  exception when raise_exception then null; end;
  begin
    perform public.prepare_transfer_period_close(j,rev,'{}'::uuid[],plan,'backup');
    raise exception 'missing item accepted' using errcode='XX000';
  exception when raise_exception then null; end;
  response:=public.prepare_transfer_period_close(j,rev,array[item,pending_item],plan,'backup');
  archive:=(response->>'archive_id')::uuid;
  if archive is null then raise exception 'archive missing'; end if;
  if (select count(*) from public.inventory_transfers where archived_at is not null)<>1 then raise exception 'archived wrong documents'; end if;
  if exists(select 1 from public.inventory_transfers where status='pending_receipt' and archived_at is not null) then raise exception 'pending document locked'; end if;
  if (select count(*) from public.inventory_transfers where status='pending_receipt' and archive_id=archive and archived_at is null)<>1 then raise exception 'pending report membership missing'; end if;
  update public.inventory_transfers set status='completed' where id='00000000-0000-0000-0000-000000000014';
  if exists(select 1 from jsonb_array_elements(public.transfer_archive_snapshot()) e where e->'transfer'->>'id'='00000000-0000-0000-0000-000000000014') then raise exception 'closed report member exported again'; end if;
  if (select file_base64 from public.transfer_summary_archives where id=archive)<>expected_file then raise exception 'native XLSX altered'; end if;
  if (public.prepare_transfer_period_close(j,rev,array[item,pending_item],plan,'backup')->>'archive_id')::uuid<>archive then raise exception 'duplicate archive'; end if;
  if public.report_transfer_period_close_error(j,'simulated lost response')->>'status'<>'processing' then raise exception 'prepared work discarded'; end if;
  if public.complete_transfer_period_close(j)->>'status'<>'completed' then raise exception 'completion failed'; end if;
  if public.complete_transfer_period_close(j)->>'status'<>'completed' then raise exception 'completion not idempotent'; end if;
  if (select period_start from public.transfer_active_period where singleton)<>date '2026-12-28' then raise exception 'period not updated'; end if;
  if (select count(*) from public.transfer_summary_archives)<>1 then raise exception 'duplicate archive'; end if;
end $$;
reset role;
do $$
begin
  if has_function_privilege('authenticated','public.request_transfer_period_close(uuid,uuid,date,date)','EXECUTE') then raise exception 'client can bypass Edge authorisation'; end if;
  if has_column_privilege('authenticated','public.transfer_sheet_refresh_requests','period_start','INSERT') then raise exception 'legacy direct queue write still allowed'; end if;
end $$;
