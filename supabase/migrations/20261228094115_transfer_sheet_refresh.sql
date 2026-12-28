begin;
create table public.transfer_sheet_refresh_requests (
    id uuid primary key default gen_random_uuid(),
    requested_by uuid not null default auth.uid(),
    period_start date not null,
    period_end date not null,
    status text not null default 'pending',
    created_at timestamptz not null default now(),
    started_at timestamptz,
    finished_at timestamptz,
    error_message text,
    archive_name text,

    constraint transfer_refresh_valid_period
        check (period_end >= period_start),

    constraint transfer_refresh_valid_status
        check (status in (
            'pending',
            'processing',
            'completed',
            'failed'
        ))
);
alter table public.transfer_sheet_refresh_requests
    enable row level security;
revoke all on public.transfer_sheet_refresh_requests
    from public, anon, authenticated;
grant select on public.transfer_sheet_refresh_requests
    to authenticated;
grant insert (period_start, period_end)
    on public.transfer_sheet_refresh_requests
    to authenticated;
grant select, insert, update
    on public.transfer_sheet_refresh_requests
    to service_role;
create policy transfer_refresh_admin_read
on public.transfer_sheet_refresh_requests
for select to authenticated
using (
    (select public.is_inventory_admin())
);
create policy transfer_refresh_admin_create
on public.transfer_sheet_refresh_requests
for insert to authenticated
with check (
    (select public.is_inventory_admin())
    and requested_by = (select auth.uid())
    and status = 'pending'
);
create unique index transfer_refresh_one_active
on public.transfer_sheet_refresh_requests ((1))
where status in ('pending', 'processing');
commit;
