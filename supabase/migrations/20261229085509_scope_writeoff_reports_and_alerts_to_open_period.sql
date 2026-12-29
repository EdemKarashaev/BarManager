create table public.bm_writeoff_period(singleton boolean primary key default true check(singleton), period_start date not null,period_end date not null,check(period_start<=period_end));
alter table public.bm_writeoff_period enable row level security;
revoke all on public.bm_writeoff_period from public,anon,authenticated;
grant select on public.bm_writeoff_period to authenticated;
create policy read_writeoff_dates on public.bm_writeoff_period for select to authenticated using(true);
insert into public.bm_writeoff_period(period_start,period_end) values('2026-12-28','2027-01-31');
create function public.bm_current_writeoff_day(day_value date) returns boolean language sql stable set search_path='' as $$select exists(select 1 from public.bm_writeoff_period where day_value between period_start and period_end)$$;
revoke all on function public.bm_current_writeoff_day(date) from public,anon;
grant execute on function public.bm_current_writeoff_day(date) to authenticated,service_role;
create policy current_writeoff_dates on public.bm_writeoff_days as restrictive for select to authenticated using(public.bm_current_writeoff_day(work_date));
create policy current_writeoff_dates on public.bm_writeoff_extra_drafts as restrictive for select to authenticated using(public.bm_current_writeoff_day(work_date));
create policy current_writeoff_dates on public.bm_writeoff_alerts as restrictive for select to authenticated using(public.bm_current_writeoff_day(work_date));
CREATE OR REPLACE FUNCTION public.bm_writeoff_read_days(p_location uuid, p_first date, p_end date, p_pending boolean)
 RETURNS TABLE(work_date date, status text, entries jsonb, revision integer, can_return boolean, can_continue boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with access as (
    select public.bm_writeoff_access(p_location) as role
  ), scope as (
    select role, case when role <> 'admin'
      then bm_writeoffs_private.hidden_writeoff_keys(p_location) else '{}'::text[] end
      || bm_writeoffs_private.removed_writeoff_keys(p_location) as hidden
    from access where role is not null and p_location is not null
  )
  select d.work_date, d.status, d.entries - scope.hidden, d.revision,
    eligibility.eligible and d.status in ('pending','approved'),
    eligibility.eligible and d.status = 'draft'
  from scope cross join public.bm_writeoff_days d
  cross join lateral (select
    bm_writeoffs_private.can_rework_writeoff(scope.role, d.work_date)
    and (scope.role = 'senior' or d.submitted_by = auth.uid()) as eligible
  ) eligibility
  where d.location_id = p_location and public.bm_current_writeoff_day(d.work_date)
    and ((p_pending and d.status = 'pending') or (not p_pending and d.work_date >= p_first and d.work_date < p_end))
  order by case when p_pending then d.work_date end desc, d.work_date;
$function$
;
CREATE OR REPLACE FUNCTION bm_writeoffs_private.remind_after_two_days(p_first_day date)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare yesterday date := (now() at time zone 'Europe/Moscow')::date - 1;
begin
  insert into public.bm_writeoff_alerts(user_id,location_id,work_date,kind)
  select s.user_id,l.id,dates.work_date,'missing'
  from public.order_locations l
  cross join lateral bm_writeoffs_private.seniors(l.id) s
  cross join (values (yesterday-1),(yesterday)) dates(work_date)
  where l.is_active and dates.work_date >= p_first_day and public.bm_current_writeoff_day(dates.work_date)
  and exists (select 1 from public.bm_writeoff_rules r where r.location_id=l.id and r.item_key like 't:%')
  and not exists (select 1 from public.bm_writeoff_days d where d.location_id=l.id and d.work_date=dates.work_date and d.status <> 'draft')
  on conflict (user_id,location_id,work_date,kind) do update
  set resolved=false,seen=false,created_at=now()
  where bm_writeoff_alerts.resolved;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.bm_sheet_dec26(p_tab text, p_rows jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  loc uuid;
  start_day constant date := date '2026-12-01';
  last_day date := least(date '2026-12-31',(now() at time zone 'Europe/Moscow')::date);
  d date;
  batch record;
  saved public.bm_writeoff_days;
  additions jsonb;
  imported int:=0;
  rules jsonb;
  days jsonb;
  removed jsonb;
begin
  if not exists(select 1 from bm_writeoffs_private.sheet_key
     where account_id=auth.uid() and auth.uid() is not null) then raise exception 'Access denied'; end if;
  if p_tab is null or p_tab not in ('Васька','Озерки','Восход','Площадь','Победа','ЮЗ','Фьюче')
     or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>5000
     then raise exception 'Invalid sheet request'; end if;
  select id into strict loc from public.order_locations where is_active and lower(btrim(name))=lower(p_tab);
  perform pg_advisory_xact_lock(hashtextextended('bm_writeoff_rows:'||loc::text,0));
  select jsonb_object_agg(r.item_key,jsonb_build_object('name',r.name,'limit',t.threshold,
    'daily',r.show_daily or r.item_key like 't:%' or t.default_quantity is not null))
    into rules from public.bm_writeoff_rules r join public.bm_writeoff_thresholds t using(threshold_key)
    where r.location_id=loc and r.is_active and not r.is_hidden and t.removed_at is null;
  if rules is null then raise exception 'No visible rows'; end if;
  for batch in select i.day_no,jsonb_agg(to_jsonb(i)) items
    from jsonb_to_recordset(p_rows) i(day_no int,k text,q numeric,label text)
    group by i.day_no order by i.day_no
  loop
    if batch.day_no is null or batch.day_no not between 1 and 31 then continue; end if;
    d:=start_day+(batch.day_no-1);
    if not public.bm_current_writeoff_day(d) or d>last_day then continue; end if;
    select * into saved from public.bm_writeoff_days where location_id=loc and work_date=d for update;
    if saved.status in ('draft','approved') or saved.entries='{}'::jsonb then continue; end if;
    select jsonb_object_agg(r.item_key,jsonb_build_object('name',r.name,'unit',r.unit,
      'quantity',i.q,'comment','','photo',null,'source','google-sheets')) into additions
    from jsonb_to_recordset(batch.items) i(k text,q numeric,label text)
    join public.bm_writeoff_rules r on r.location_id=loc and r.item_key=i.k and r.name=i.label
    join public.bm_writeoff_thresholds t using(threshold_key)
    where r.is_active and not r.is_hidden and t.removed_at is null
      and (r.show_daily or r.item_key like 't:%' or t.default_quantity is not null)
      and i.q between 0 and 1000000 and (t.threshold is null or i.q<=t.threshold)
      and not (coalesce(saved.entries,'{}') ? i.k)
      and not exists(select 1 from bm_writeoffs_private.sheet_removed z
        where z.location_id=loc and z.work_date=d and z.item_key=i.k);
    if additions is null then continue; end if;
    if (select count(*) from jsonb_object_keys(coalesce(saved.entries,'{}')||additions))>250
      then raise exception 'Too many items'; end if;
    if saved.revision is null then
      if not exists(select 1 from bm_writeoffs_private.seniors(loc)) then raise exception 'No senior assigned'; end if;
      -- Record the dedicated integration account.
      insert into public.bm_writeoff_days(location_id,work_date,status,entries,submitted_by)
      values(loc,d,'pending',additions,auth.uid());
      insert into public.bm_writeoff_alerts(user_id,location_id,work_date,kind)
        select user_id,loc,d,'approval' from bm_writeoffs_private.seniors(loc)
        on conflict(user_id,location_id,work_date,kind) do update set seen=false,resolved=false;
      update public.bm_writeoff_alerts set resolved=true where location_id=loc and work_date=d and kind='missing';
    else
      update public.bm_writeoff_days set entries=entries||additions,revision=revision+1,updated_at=now()
      where location_id=loc and work_date=d and status='pending';
    end if;
    imported:=imported+(select count(*) from jsonb_object_keys(additions));
  end loop;
  select jsonb_object_agg(extract(day from a.work_date)::int::text,
    jsonb_build_object('status',a.status,'empty',a.entries='{}'::jsonb,'values',
      coalesce((select jsonb_object_agg(j.key,j.value->'quantity') from jsonb_each(a.entries) j
        where rules ? j.key and a.status<>'draft'),'{}'))) into days
  from public.bm_writeoff_days a where a.location_id=loc and public.bm_current_writeoff_day(a.work_date) and a.work_date between start_day and last_day;
  select jsonb_object_agg(extract(day from z.work_date)::int::text||':'||z.item_key,true)
  into removed from bm_writeoffs_private.sheet_removed z where z.location_id=loc
    and public.bm_current_writeoff_day(z.work_date) and z.work_date between start_day and last_day and rules ? z.item_key;
  return jsonb_build_object('rules',rules,'days',coalesce(days,'{}'),'removed',coalesce(removed,'{}'),
    'through',greatest(0,last_day-start_day+1),'imported',imported);
end $function$
;
create function bm_writeoffs_private.guard_report_period() returns trigger language plpgsql set search_path='' as $$
begin
 if not public.bm_current_writeoff_day(new.work_date) or (tg_op='UPDATE' and not public.bm_current_writeoff_day(old.work_date)) then raise exception 'Дата вне открытого периода списаний'; end if;
 return new;
end $$;
create trigger guard_report_period before insert or update on public.bm_writeoff_days for each row execute function bm_writeoffs_private.guard_report_period();
