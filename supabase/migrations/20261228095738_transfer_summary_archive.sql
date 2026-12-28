begin;
create table public.transfer_summary_archives (
    id uuid primary key default gen_random_uuid(),
    period_start date not null,
    period_end date not null,
    filename text not null,
    file_base64 text not null,
    created_at timestamptz not null default now(),
    created_by uuid not null default auth.uid(),

    constraint archive_valid_period
        check (period_end >= period_start),

    constraint archive_file_size
        check (length(file_base64) between 1 and 20000000),

    constraint archive_unique_period
        unique (period_start, period_end)
);
alter table public.transfer_summary_archives
    enable row level security;
revoke all on public.transfer_summary_archives
    from public, anon, authenticated;
grant select on public.transfer_summary_archives
    to authenticated;
grant insert (
    period_start,
    period_end,
    filename,
    file_base64
) on public.transfer_summary_archives
    to authenticated;
create policy transfer_archive_admin_read
on public.transfer_summary_archives
for select to authenticated
using ((select public.is_inventory_admin()));
create policy transfer_archive_admin_insert
on public.transfer_summary_archives
for insert to authenticated
with check (
    (select public.is_inventory_admin())
    and created_by = (select auth.uid())
);
commit;
