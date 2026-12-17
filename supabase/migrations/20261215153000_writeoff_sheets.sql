-- Run as database owner. The credential is issued separately, never in the app.
create table if not exists bm_writeoffs_private.sheet_key (
  singleton boolean primary key check (singleton),
  account_id uuid not null references auth.users(id) on delete cascade
);
create table if not exists bm_writeoffs_private.sheet_removed (
  location_id uuid, work_date date, item_key text,
  primary key(location_id,work_date,item_key)
);
revoke all on bm_writeoffs_private.sheet_key, bm_writeoffs_private.sheet_removed from public, anon, authenticated;

-- Keep the installed version of the save routine, including any newer photo handling.
do $migration$
declare
  body text := pg_get_functiondef('public.bm_writeoff_save(uuid,date,jsonb,integer)'::regprocedure);
  needle text := 'and not coalesce(rule.is_active and not rule.is_hidden';
begin
  if position(needle in body)>0 and position('quantity > shared_threshold and reason ~' in body)=0 then
    execute replace(body, needle,
      'and not coalesce(quantity > shared_threshold and reason ~ ''[^[:space:]]'',false) ' || needle);
  elsif position('quantity > shared_threshold and reason ~' in body)=0
      and position('Прикрепите фото для' in body)>0 then
    raise exception 'Unexpected photo validation';
  end if;
  if to_regprocedure('public.bm_writeoff_save_v2(uuid,date,jsonb,integer)') is not null then
    body:=pg_get_functiondef('public.bm_writeoff_save_v2(uuid,date,jsonb,integer)'::regprocedure);
    needle:='if staff_role in (''bartender'',''senior'') and photo_path is null and not forced_without_photo then';
    if position(needle in body)>0 then
      execute replace(body,needle,$check$
    if threshold_exceeded and photo_path is null and coalesce(reason,'') !~ '[^[:space:]]' then
      raise exception 'Выше порога для «%». Добавьте комментарий или фото.',entry_name;
    end if;
    if staff_role in ('bartender','senior') and photo_path is null and not threshold_exceeded then$check$);
    elsif position('and photo_path is null and not threshold_exceeded then' in body)=0 then
      raise exception 'Unexpected v2 validation';
    end if;
  end if;
end $migration$;

create or replace function bm_writeoffs_private.sheet_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare x record;
begin
  if tg_op='UPDATE' then
    insert into bm_writeoffs_private.sheet_removed
      select old.location_id,old.work_date,k from jsonb_object_keys(old.entries) k
      where not (new.entries ? k) on conflict do nothing;
  end if;
  if new.status='draft' then return new; end if;
  for x in
    select j.key,j.value,t.threshold
    from jsonb_each(new.entries) j
    left join public.bm_writeoff_rules r on r.location_id=new.location_id and r.item_key=j.key
    left join public.bm_writeoff_catalog c on j.key='c:'||c.code and r.item_key is null
    join public.bm_writeoff_thresholds t on t.threshold_key=coalesce(r.threshold_key,c.threshold_key)
    where t.removed_at is null and (j.value->>'quantity')::numeric>t.threshold
  loop
    if tg_op='UPDATE' and old.status<>'draft' and old.entries->x.key=x.value then continue; end if;
    if coalesce(x.value->>'comment','') !~ '[^[:space:]]' and not exists (
      select 1 from storage.objects o where bucket_id='bar-writeoff-photos'
      and o.name=x.value->>'photo' and split_part(o.name,'/',1)=new.location_id::text
    ) then raise exception 'Выше порога для «%». Добавьте комментарий или фото.', x.value->>'name'; end if;
  end loop;
  return new;
end $$;
revoke all on function bm_writeoffs_private.sheet_guard() from public,anon,authenticated;
drop trigger if exists bm_sheet_guard on public.bm_writeoff_days;
create trigger bm_sheet_guard before insert or update of entries,status on public.bm_writeoff_days
for each row execute function bm_writeoffs_private.sheet_guard();

-- Only the seven named restaurants and December 2026. Never return notes, photos or staff data.
create or replace function public.bm_sheet_dec26(p_tab text,p_rows jsonb default '[]')
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function public.bm_sheet_dec26(text,jsonb) from public,authenticated,anon;
grant execute on function public.bm_sheet_dec26(text,jsonb) to authenticated;
