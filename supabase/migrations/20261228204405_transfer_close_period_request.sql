begin;
-- Earlier migrations are restored verbatim from the deployed database.
alter table public.transfer_sheet_refresh_requests
  add column if not exists snapshot_id uuid references public.transfer_download_snapshots(id),
  add column if not exists archive_id uuid references public.transfer_summary_archives(id),
  add column if not exists previous_start date,
  add column if not exists previous_end date,
  add column if not exists sheet_plan jsonb;
create unique index if not exists transfer_refresh_snapshot_unique
  on public.transfer_sheet_refresh_requests(snapshot_id) where snapshot_id is not null;
alter table public.transfer_summary_archives
  add column if not exists file_sha256 text,
  add column if not exists source_snapshot jsonb,
  add column if not exists sheet_revision text;
-- Only server-authenticated endpoints can write archive/queue.
revoke insert on public.transfer_sheet_refresh_requests from public,anon,authenticated;
revoke insert(period_start,period_end) on public.transfer_sheet_refresh_requests from public,anon,authenticated;
revoke insert on public.transfer_summary_archives from public,anon,authenticated;
revoke insert(period_start,period_end,filename,file_base64) on public.transfer_summary_archives from public,anon,authenticated;
grant select,insert,update on public.transfer_sheet_refresh_requests to service_role;
grant select,insert on public.transfer_summary_archives to service_role;
create table if not exists public.transfer_active_period (
  singleton boolean primary key default true check(singleton),
  period_start date not null,
  period_end date not null check(period_end>=period_start),
  updated_at timestamptz not null default now()
);
-- Existing Google Script's December fallback; this is the current period, not a close.
insert into public.transfer_active_period(singleton,period_start,period_end)
values(true,'2026-12-01','2026-12-31') on conflict(singleton) do nothing;
alter table public.transfer_active_period enable row level security;
revoke all on public.transfer_active_period from public,anon,authenticated;
grant select on public.transfer_active_period to authenticated;
grant select,update on public.transfer_active_period to service_role;
create policy transfer_period_read on public.transfer_active_period for select to authenticated
using ((select public.bm_has_permission('transfers',1)));

-- All four worker functions are SECURITY INVOKER, executable only by service_role.
-- The Edge Function checks the user's actual session and is_inventory_admin
-- before supplying p_admin; the client cannot call this RPC directly.
create or replace function public.request_transfer_period_close(
  p_admin uuid,p_snapshot_id uuid,p_period_start date,p_period_end date
) returns uuid language plpgsql set search_path='' as $$
declare s public.transfer_download_snapshots%rowtype;
        active public.transfer_active_period%rowtype;
        job public.transfer_sheet_refresh_requests%rowtype;
        job_id uuid;
begin
  if p_admin is null then raise exception 'Недостаточно прав'; end if;
  select * into active from public.transfer_active_period where singleton for update;
  select * into s from public.transfer_download_snapshots where id=p_snapshot_id and created_by=p_admin for update;
  if not found then raise exception 'Скачанная таблица не найдена'; end if;
  select * into job from public.transfer_sheet_refresh_requests where snapshot_id=s.id;
  if found then
    if job.requested_by=p_admin and job.period_start=p_period_start and job.period_end=p_period_end then return job.id; end if;
    raise exception 'Для другого периода скачайте таблицу повторно';
  end if;
  if p_period_start is null or p_period_end is null or
     p_period_start<=active.period_start or p_period_start>active.period_end+1 or
     p_period_end<p_period_start or p_period_end<>(date_trunc('month',p_period_start::timestamp)+interval '2 months - 1 day')::date then
    raise exception 'Начало должно продвигать текущий период; окончание — последний день следующего месяца';
  end if;
  if s.consumed_at is not null or s.expires_at<=now() or s.sheet_revision is null then
    raise exception 'Скачайте свежую версию таблицы';
  end if;
  if public.transfer_archive_snapshot() is distinct from s.source_snapshot then
    raise exception 'Перемещения изменились. Скачайте таблицу повторно';
  end if;
  if exists(select 1 from public.transfer_sheet_refresh_requests where status in ('pending','processing')) then
    raise exception 'Обновление уже выполняется';
  end if;
  insert into public.transfer_sheet_refresh_requests(requested_by,period_start,period_end,snapshot_id,previous_start,previous_end)
  values(p_admin,p_period_start,p_period_end,s.id,active.period_start,active.period_end)
  returning id into job_id;
  update public.transfer_download_snapshots set consumed_at=now() where id=s.id;
  return job_id;
end $$;

create or replace function public.claim_transfer_period_close()
returns jsonb language plpgsql set search_path='' as $$
declare j public.transfer_sheet_refresh_requests%rowtype; revision text;
begin
  select * into j from public.transfer_sheet_refresh_requests
    where status in ('processing','pending') and snapshot_id is not null
    order by created_at,id limit 1 for update;
  if not found then return '{}'::jsonb; end if;
  if j.status='pending' then
    update public.transfer_sheet_refresh_requests set status='processing',started_at=now() where id=j.id;
  end if;
  select sheet_revision into revision from public.transfer_download_snapshots where id=j.snapshot_id;
  return jsonb_build_object('id',j.id,'period_start',j.period_start,'period_end',j.period_end,
    'previous_start',j.previous_start,'previous_end',j.previous_end,
    'sheet_revision',revision,'archive_id',j.archive_id,'sheet_plan',j.sheet_plan);
end $$;

create or replace function public.prepare_transfer_period_close(
  p_id uuid,p_sheet_revision text,p_item_ids uuid[],p_plan jsonb,p_archive_name text
) returns jsonb language plpgsql set search_path='' as $$
declare j public.transfer_sheet_refresh_requests%rowtype;
        s public.transfer_download_snapshots%rowtype;
        active public.transfer_active_period%rowtype;
        expected uuid[]; supplied uuid[]; a_id uuid;
begin
  -- Same ordering as request; lock tables briefly to make snapshot validation
  -- and archiving indivisible, including concurrent inserts/receipts.
  select * into active from public.transfer_active_period where singleton for update;
  select * into j from public.transfer_sheet_refresh_requests where id=p_id and status='processing' for update;
  if not found then raise exception 'Задание не выполняется'; end if;
  if j.archive_id is not null then
    return jsonb_build_object('archive_id',j.archive_id);
  end if;
  if active.period_start<>j.previous_start or active.period_end<>j.previous_end then
    raise exception 'Активный период изменился';
  end if;
  select * into s from public.transfer_download_snapshots where id=j.snapshot_id for update;
  if not found or s.expires_at<=now() or s.sheet_revision is null or s.sheet_revision is distinct from p_sheet_revision then
    raise exception 'Снимок таблицы устарел';
  end if;
  if jsonb_typeof(p_plan) is distinct from 'object' or jsonb_typeof(p_plan->'requests') is distinct from 'array' or
     octet_length(p_plan::text)>1000000 or p_archive_name is null or length(p_archive_name)>100 then
    raise exception 'Некорректный план';
  end if;
  lock table public.inventory_transfers, public.inventory_transfer_items in share row exclusive mode;
  if public.transfer_archive_snapshot() is distinct from s.source_snapshot then
    raise exception 'Перемещения изменились после скачивания';
  end if;
  -- Every eligible item has to be present in the sheet plan, and a document
  -- is archived only when all of its items are covered. No pending/draft row.
  select coalesce(array_agg(i.id order by i.id),'{}'::uuid[]) into expected
  from public.inventory_transfer_items i
  join public.inventory_transfers t on t.id=i.transfer_id
  join public.order_locations src on src.id=t.from_location_id
  join public.order_locations dst on dst.id=t.to_location_id
  where t.archived_at is null and t.sent_at is not null and
    (t.sent_at at time zone 'Europe/Moscow')::date<j.period_start and
    t.status in ('completed','cancelled') and src.name<>'Хэппи' and dst.name<>'Хэппи';
  select coalesce(array_agg(x order by x),'{}'::uuid[]) into supplied from unnest(p_item_ids) x;
  if p_item_ids is null or supplied is distinct from expected or
     p_plan->'archiveItemIds' is distinct from to_jsonb(supplied) then
    raise exception 'План не покрывает все завершённые позиции или содержит лишние';
  end if;
  insert into public.transfer_summary_archives(period_start,period_end,filename,file_base64,created_by,file_sha256,source_snapshot,sheet_revision)
  values(j.previous_start,j.period_start-1,s.filename,s.file_base64,j.requested_by,s.file_sha256,s.source_snapshot,s.sheet_revision)
  returning id into a_id;
  update public.inventory_transfers t set archived_at=now(),archive_id=a_id
  where t.archived_at is null and t.status in ('completed','cancelled') and exists(
    select 1 from public.inventory_transfer_items i where i.transfer_id=t.id and i.id=any(expected));
  update public.transfer_sheet_refresh_requests
  set archive_id=a_id,sheet_plan=p_plan,archive_name=p_archive_name,error_message=null where id=j.id;
  return jsonb_build_object('archive_id',a_id,'items',cardinality(expected));
end $$;

create or replace function public.complete_transfer_period_close(p_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare j public.transfer_sheet_refresh_requests%rowtype;
begin
  perform 1 from public.transfer_active_period where singleton for update;
  select * into j from public.transfer_sheet_refresh_requests where id=p_id for update;
  if not found then raise exception 'Задание не найдено'; end if;
  if j.status='completed' then return jsonb_build_object('status','completed'); end if;
  if j.status<>'processing' or j.archive_id is null or j.sheet_plan is null then raise exception 'Архив не подготовлен'; end if;
  update public.transfer_active_period set period_start=j.period_start,period_end=j.period_end,updated_at=now() where singleton;
  update public.transfer_sheet_refresh_requests set status='completed',finished_at=now(),error_message=null where id=j.id;
  return jsonb_build_object('status','completed');
end $$;

create or replace function public.report_transfer_period_close_error(p_id uuid,p_error text)
returns jsonb language plpgsql set search_path='' as $$
declare j public.transfer_sheet_refresh_requests%rowtype; next_status text;
begin
  select * into j from public.transfer_sheet_refresh_requests where id=p_id for update;
  if not found then raise exception 'Задание не найдено'; end if;
  if j.status not in ('processing','pending') then return jsonb_build_object('status',j.status); end if;
  next_status:=case when j.archive_id is null then 'failed' else 'processing' end;
  update public.transfer_sheet_refresh_requests set status=next_status,error_message=left(p_error,1000),
    finished_at=case when next_status='failed' then now() else null end where id=j.id;
  return jsonb_build_object('status',next_status);
end $$;
revoke all on function public.request_transfer_period_close(uuid,uuid,date,date) from public,anon,authenticated;
revoke all on function public.claim_transfer_period_close() from public,anon,authenticated;
revoke all on function public.prepare_transfer_period_close(uuid,text,uuid[],jsonb,text) from public,anon,authenticated;
revoke all on function public.complete_transfer_period_close(uuid) from public,anon,authenticated;
revoke all on function public.report_transfer_period_close_error(uuid,text) from public,anon,authenticated;
grant execute on function public.request_transfer_period_close(uuid,uuid,date,date) to service_role;
grant execute on function public.claim_transfer_period_close() to service_role;
grant execute on function public.prepare_transfer_period_close(uuid,text,uuid[],jsonb,text) to service_role;
grant execute on function public.complete_transfer_period_close(uuid) to service_role;
grant execute on function public.report_transfer_period_close_error(uuid,text) to service_role;
commit;
