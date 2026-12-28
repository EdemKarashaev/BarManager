begin;
-- Archive report membership (archive_id) is independent of locking the operational document (archived_at).
-- A pending document remains in the inbox and can be confirmed after period closure.
alter table public.inventory_transfers drop constraint inventory_transfer_archive_consistency;
alter table public.inventory_transfers add constraint inventory_transfer_archive_consistency
  check (archived_at is null or archive_id is not null);
create or replace function public.guard_archived_inventory_transfer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.archived_at is not null then
    raise exception
      'Перемещение находится в архиве. Изменение запрещено.'
      using errcode = '55000';
  end if;

  if TG_OP = 'DELETE' then
    if old.archive_id is not null then raise exception 'Документ включён в архив отчёта' using errcode = '55000'; end if;
    return old;
  end if;

  if (
    old.archived_at is distinct from new.archived_at
    or old.archive_id is distinct from new.archive_id
  ) and current_user not in ('postgres', 'service_role') then
    raise exception 'Архивирование доступно только серверу'
      using errcode = '42501';
  end if;

  return new;
end;
$$;
create or replace function public.get_inventory_transfer_summary(
  p_before_sent_at timestamptz default null,
  p_before_item_id uuid default null
)
returns table (
  item_id uuid,
  sent_at timestamptz,
  date_period text,
  sender text,
  recipient text,
  product text,
  unit text,
  sent_quantity numeric,
  received_quantity numeric,
  status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    i.id,
    t.sent_at,
    (
      select max(h.details->>'date_period')
      from public.inventory_transfer_history h
      where h.transfer_id = t.id
        and h.action = 'imported_from_sheet'
        and h.details->>'date_is_approximate' = 'true'
    ),
    sender.name::text,
    recipient.name::text,
    n.name::text,
    n.unit::text,
    i.sent_quantity,
    i.received_quantity,
    t.status::text
  from public.inventory_transfers t
  join public.inventory_transfer_items i on i.transfer_id = t.id
  join public.order_locations sender on sender.id = t.from_location_id
  join public.order_locations recipient on recipient.id = t.to_location_id
  join public.inventory_nomenclature n on n.id = i.nomenclature_id
  where (select public.bm_has_permission('transfers', 1))
    and (
      (select public.bm_has_permission('transfers', 2))
      or exists (
        select 1 from public.staff_locations sl
        where sl.user_id = (select auth.uid())
          and sl.location_id in (t.from_location_id, t.to_location_id)
      )
    )
    and t.archive_id is null
    and t.sent_at is not null
    and t.status <> 'draft'
    and (
      (p_before_sent_at is null and p_before_item_id is null)
      or (t.sent_at, i.id) < (p_before_sent_at, p_before_item_id)
    )
  order by t.sent_at desc, i.id desc
  limit 51;
$$;
create or replace function public.transfer_archive_snapshot()
returns jsonb
language sql stable security invoker
set search_path = ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'transfer',to_jsonb(t),
    'items',coalesce((
      select jsonb_agg(to_jsonb(i) order by i.id)
      from public.inventory_transfer_items i where i.transfer_id=t.id
    ),'[]'::jsonb)
  ) order by t.id),'[]'::jsonb)
  from public.inventory_transfers t
  where t.archive_id is null and t.sent_at is not null and t.status <> 'draft';
$function$;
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
  -- Every sent document in the closing reporting period is covered; a pending
  -- document enters the report but remains editable for actual receipt.
  select coalesce(array_agg(i.id order by i.id),'{}'::uuid[]) into expected
  from public.inventory_transfer_items i
  join public.inventory_transfers t on t.id=i.transfer_id
  join public.order_locations src on src.id=t.from_location_id
  join public.order_locations dst on dst.id=t.to_location_id
  where t.archive_id is null and t.sent_at is not null and
    (t.sent_at at time zone 'Europe/Moscow')::date>=j.previous_start and
    (t.sent_at at time zone 'Europe/Moscow')::date<j.period_start and
    t.status <> 'draft' and src.name<>'Хэппи' and dst.name<>'Хэппи';
  select coalesce(array_agg(x order by x),'{}'::uuid[]) into supplied from unnest(p_item_ids) x;
  if p_item_ids is null or supplied is distinct from expected or
     p_plan->'archiveItemIds' is distinct from to_jsonb(supplied) then
    raise exception 'План не покрывает все позиции периода или содержит лишние';
  end if;
  insert into public.transfer_summary_archives(period_start,period_end,filename,file_base64,created_by,file_sha256,source_snapshot,sheet_revision)
  values(j.previous_start,j.period_start-1,s.filename,s.file_base64,j.requested_by,s.file_sha256,s.source_snapshot,s.sheet_revision)
  returning id into a_id;
  update public.inventory_transfers t set archive_id=a_id,
    archived_at=case when t.status in ('completed','cancelled') then now() else null end
  where t.archive_id is null and exists(
    select 1 from public.inventory_transfer_items i where i.transfer_id=t.id and i.id=any(expected));
  update public.transfer_sheet_refresh_requests
  set archive_id=a_id,sheet_plan=p_plan,archive_name=p_archive_name,error_message=null where id=j.id;
  return jsonb_build_object('archive_id',a_id,'items',cardinality(expected));
end $$;


commit;
