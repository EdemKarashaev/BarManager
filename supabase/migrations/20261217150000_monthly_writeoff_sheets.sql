CREATE OR REPLACE FUNCTION public.bm_sheet_month(p_month date, p_tab text, p_rows jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  loc uuid;
  start_day constant date := p_month;
  today constant date := (now() at time zone 'Europe/Moscow')::date;
  current_start constant date := date_trunc('month',today::timestamp)::date;
  last_day date := least((start_day+interval '1 month')::date-1,today);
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
  if p_month is null or extract(day from p_month)<>1 or p_month<date '2027-01-01'
     or p_month>current_start+interval '1 month'
     or (p_month<current_start-interval '1 month' and p_rows<>'[]'::jsonb)
     then raise exception 'Invalid month'; end if;
  if p_tab is null or p_tab not in ('Васька','Озерки','Восход','Площадь','Победа','ЮЗ','Фьюче')
     or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>5000
     then raise exception 'Invalid sheet request'; end if;
  select id into strict loc from public.order_locations where is_active and lower(btrim(name))=lower(p_tab);
  perform pg_advisory_xact_lock(hashtextextended('bm_writeoff_rows:'||loc::text,0));
  select jsonb_object_agg(r.item_key,jsonb_build_object('name',r.name,'unit',r.unit,'sort',r.sort_order,'limit',t.threshold,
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
    if d>last_day then continue; end if;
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
  from public.bm_writeoff_days a where a.location_id=loc and a.work_date between start_day and last_day;
  select jsonb_object_agg(extract(day from z.work_date)::int::text||':'||z.item_key,true)
  into removed from bm_writeoffs_private.sheet_removed z where z.location_id=loc
    and z.work_date between start_day and last_day and rules ? z.item_key;
  return jsonb_build_object('rules',rules,'days',coalesce(days,'{}'),'removed',coalesce(removed,'{}'),
    'through',greatest(0,last_day-start_day+1),'imported',imported);
end $function$;
revoke all on function public.bm_sheet_month(date,text,jsonb) from public,anon,authenticated;
grant execute on function public.bm_sheet_month(date,text,jsonb) to authenticated;
