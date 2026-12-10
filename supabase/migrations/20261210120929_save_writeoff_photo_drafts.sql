-- Unsubmitted rows are separate from submitted write-offs and their review alerts.
create table public.bm_writeoff_extra_drafts (
  location_id uuid not null references public.order_locations(id) on delete cascade,
  work_date date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  item_key text not null check (item_key like 'c:%'),
  name text not null check (length(name) between 1 and 250),
  unit text not null check (length(unit) <= 30),
  quantity text not null check (length(quantity) <= 64),
  comment text not null check (length(comment) <= 2000),
  photo_path text not null check (
    photo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    and split_part(photo_path, '/', 1) = location_id::text
    and split_part(photo_path, '/', 2) = user_id::text
  ),
  primary key (location_id, user_id, work_date, item_key)
);

alter table public.bm_writeoff_extra_drafts enable row level security;
revoke all on public.bm_writeoff_extra_drafts from public, anon, authenticated;
grant select, insert, update, delete on public.bm_writeoff_extra_drafts to authenticated;

create policy writeoff_extra_drafts_owner on public.bm_writeoff_extra_drafts
  for all to authenticated
  using (
    user_id = (select auth.uid())
    and public.bm_writeoff_access(location_id) in ('bartender', 'senior')
  )
  with check (
    user_id = (select auth.uid())
    and public.bm_writeoff_access(location_id) in ('bartender', 'senior')
    and exists (select 1 from public.order_locations o where o.id = location_id and o.is_active)
    and work_date between least(
      date_trunc('month', now() at time zone 'Europe/Moscow')::date,
      (now() at time zone 'Europe/Moscow')::date - 2
    ) and (now() at time zone 'Europe/Moscow')::date
    and exists (select 1 from public.bm_writeoff_catalog_at(location_id) c
      where c.code = substring(item_key from 3))
    and exists (select 1 from storage.objects o
      where o.bucket_id = 'bar-writeoff-photos' and o.name = photo_path)
  );

-- Clear only the caller's staged photos that made it into the submitted day.
create function bm_writeoffs_private.clear_submitted_extra_drafts()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.bm_writeoff_extra_drafts d
  where d.location_id = new.location_id and d.work_date = new.work_date
    and d.user_id = auth.uid()
    and d.photo_path = new.entries->d.item_key->>'photo';
  return new;
end;
$$;

revoke all on function bm_writeoffs_private.clear_submitted_extra_drafts() from public, anon, authenticated;

create trigger clear_submitted_writeoff_extra_drafts
after insert or update of entries, status on public.bm_writeoff_days
for each row when (new.status in ('pending', 'approved'))
execute function bm_writeoffs_private.clear_submitted_extra_drafts();
