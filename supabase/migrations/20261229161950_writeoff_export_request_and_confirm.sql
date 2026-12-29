create table public.bm_writeoff_exports(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid(),
 first_day date not null, last_day date not null, source_start date not null, source_end date not null,
 created_at timestamptz not null default now(), state text not null default 'queued'
 check(state in ('queued','ready','closing','applying','done','failed')),
 file_id text, problem text, digest text, revision text,
 check(source_start<=first_day and first_day<=last_day and last_day<=source_end)
);
alter table public.bm_writeoff_exports enable row level security;
revoke all on public.bm_writeoff_exports from public,anon,authenticated;
grant select(id,owner_id,first_day,last_day,source_start,source_end,created_at,state,file_id,problem) on public.bm_writeoff_exports to authenticated;
create policy own_exports on public.bm_writeoff_exports for select to authenticated using(owner_id=auth.uid() and public.bm_writeoff_access(null)='admin');
create unique index bm_writeoff_one_worker on public.bm_writeoff_exports((true)) where state in ('queued','closing','applying');

create function public.request_writeoff_export(p_first date,p_last date,p_close uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare p public.bm_writeoff_period; k uuid;
begin
 if auth.uid() is null or public.bm_writeoff_access(null) is distinct from 'admin' then raise exception 'Нет доступа'; end if;
 select * into strict p from public.bm_writeoff_period where singleton for update;
 if p_close is null then
   insert into public.bm_writeoff_exports(first_day,last_day,source_start,source_end)
   values(p_first,p_last,p.period_start,p.period_end) returning id into k;
 else
   if p_first<>p.period_start or p_last>(now() at time zone 'Europe/Moscow')::date then raise exception 'Недопустимая дата закрытия'; end if;
   update public.bm_writeoff_exports set state='closing' where id=p_close and owner_id=auth.uid() and state='ready'
     and first_day=p_first and last_day=p_last and source_start=p.period_start and source_end=p.period_end and file_id is not null returning id into strict k;
 end if;
 return k;
end $$;

create function public.bm_writeoff_export_worker(p_action text,p_id uuid default null,p_value text default null,p_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.bm_writeoff_exports; rev text; stop_day date;
begin
 if not exists(select 1 from bm_writeoffs_private.sheet_key where account_id=auth.uid()) then raise exception 'Access denied'; end if;
 select * into j from public.bm_writeoff_exports where state in ('queued','closing','applying') for update;
 if not found then return '{}'::jsonb; end if;
 if p_action='prepare' then lock table public.bm_writeoff_days in share row exclusive mode; end if;
 select md5(coalesce(string_agg(to_jsonb(d)::text,'|' order by location_id,work_date),'')) into rev
 from public.bm_writeoff_days d where work_date between j.source_start and j.source_end;
 if p_action='read' then return to_jsonb(j)||jsonb_build_object('current_rev',rev); end if;
 if p_id is distinct from j.id then raise exception 'Другой запрос'; end if;
 if (p_action='fail' and j.state<>'applying') or (p_action='abort' and j.state='applying') then
   update public.bm_writeoff_exports set state='failed',problem=left(p_value,240) where id=j.id;
 elsif p_action='ready' and j.state='queued' and p_value ~ '^[A-Za-z0-9_-]{20,100}$' and split_part(p_hash,':',1)=rev then
   update public.bm_writeoff_exports set state='ready',file_id=p_value,digest=p_hash,revision=rev where id=j.id;
 elsif p_action='prepare' and j.state='closing' and j.revision=rev and p_hash=j.digest
 and exists(select from public.bm_writeoff_period where period_start=j.source_start and period_end=j.source_end) then
   update public.bm_writeoff_exports set state='applying' where id=j.id;
 elsif p_action='finish' and j.state='applying' then
   stop_day:=case when j.last_day<j.source_end then j.source_end else (date_trunc('month',j.last_day+1::int)+interval '1 month - 1 day')::date end;
   insert into public.bm_writeoff_archives(period_start,period_end,spreadsheet_id) values(j.source_start,j.last_day,j.file_id);
   update public.bm_writeoff_period set period_start=j.last_day+1,period_end=stop_day where period_start=j.source_start and period_end=j.source_end;
   if not found then raise exception 'Период изменился'; end if;
   update public.bm_writeoff_exports set state='done' where id=j.id;
 else raise exception 'Данные изменились'; end if;
 return '{}'::jsonb;
end $$;
revoke execute on function public.request_writeoff_export(date,date,uuid),public.bm_writeoff_export_worker(text,uuid,text,text) from public,anon;
grant execute on function public.request_writeoff_export(date,date,uuid),public.bm_writeoff_export_worker(text,uuid,text,text) to authenticated;
create function bm_writeoffs_private.pause_during_rollover() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.bm_writeoff_exports where state='applying') then raise exception 'Идёт смена периода, повторите позже'; end if;
 return null;
end $$;
create trigger pause_during_rollover before insert or update or delete on public.bm_writeoff_days for each statement execute function bm_writeoffs_private.pause_during_rollover();
