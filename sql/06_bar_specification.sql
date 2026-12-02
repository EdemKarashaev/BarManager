create table public.bar_specification (
    id bigint generated always as identity primary key,
    source_key text unique,
    sort_order integer not null default 0,
    group_name text not null check (length(btrim(group_name)) between 1 and 200),
    kind text not null default 'position' check (kind in ('position', 'note')),
    name text not null check (length(btrim(name)) between 1 and 500),
    ingredients text not null default '',
    serving text not null default '',
    description text not null default '',
    comment text not null default '',
    prep_time text not null default '',
    status text not null default 'active' check (status in ('active', 'coming_soon', 'phasing_out')),
    is_archived boolean not null default false,
    revision integer not null default 0 check (revision >= 0)
);

alter table public.bar_specification enable row level security;
revoke all on table public.bar_specification from anon, authenticated;
grant select on table public.bar_specification to authenticated;
grant update (group_name, name, ingredients, serving, description, comment, prep_time,
              status, is_archived, revision)
    on public.bar_specification to authenticated;

create policy bar_specification_read
on public.bar_specification for select to authenticated
using (
    (select public.bm_has_permission('info', 1)) is true
    and (not is_archived or (select public.bm_is_admin()) is true)
);

create policy bar_specification_admin_update
on public.bar_specification for update to authenticated
using (
    (select public.bm_is_admin()) is true
    and (select public.bm_has_permission('info', 2)) is true
)
with check (
    (select public.bm_is_admin()) is true
    and (select public.bm_has_permission('info', 2)) is true
);
