create table public.bm_writeoff_archives (
 period_start date primary key, period_end date unique not null check(period_end>=period_start),
 spreadsheet_id text unique not null check(spreadsheet_id ~ '^[A-Za-z0-9_-]{20,100}$'),
 created_at timestamptz not null default now(),exclude using gist(daterange(period_start,period_end,'[]') with &&));
alter table public.bm_writeoff_archives enable row level security;
revoke all on public.bm_writeoff_archives from public,anon,authenticated;
grant select on public.bm_writeoff_archives to authenticated;
create policy writeoff_archives_admin on public.bm_writeoff_archives for select to authenticated using ((select public.bm_writeoff_access(null))='admin');
