-- Original PDFs remain in encyclopedia-books; read-only compressed page packs
-- are in a second private bucket. Existing books are preserved.
alter table public.encyclopedia_books
  add column reader_manifest jsonb;

create function public.bm_library_manifest_valid(m jsonb)
returns boolean language plpgsql immutable security invoker
set search_path = '' as $$
declare
  p jsonb;
  page_total bigint := 0;
  byte_total bigint := 0;
  n integer;
  b integer;
begin
  if m is null then return true; end if;
  if jsonb_typeof(m) <> 'object' or jsonb_typeof(m->'parts') is distinct from 'array'
    or jsonb_typeof(m->'pages') is distinct from 'number'
    or jsonb_typeof(m->'bytes') is distinct from 'number' then return false; end if;
  if (m->>'pages') !~ '^[0-9]+$' or (m->>'bytes') !~ '^[0-9]+$' then return false; end if;
  if (m->>'pages')::numeric not between 1 and 1000 or (m->>'bytes')::numeric not between 1 and 262144000
    or jsonb_array_length(m->'parts') not between 1 and 1000 then return false; end if;
  for p in select value from jsonb_array_elements(m->'parts') loop
    if jsonb_typeof(p) <> 'object' or jsonb_typeof(p->'pages') is distinct from 'number'
      or jsonb_typeof(p->'bytes') is distinct from 'number'
      or (p->>'pages') !~ '^[0-9]+$' or (p->>'bytes') !~ '^[0-9]+$' then return false; end if;
    if (p->>'pages')::numeric not between 1 and 1000 or (p->>'bytes')::numeric not between 1 and 2097152 then return false; end if;
    n := (p->>'pages')::integer; b := (p->>'bytes')::integer;
    page_total := page_total + n; byte_total := byte_total + b;
  end loop;
  return page_total = (m->>'pages')::integer and byte_total = (m->>'bytes')::bigint;
exception when others then return false;
end;
$$;
revoke all on function public.bm_library_manifest_valid(jsonb) from public, anon;
grant execute on function public.bm_library_manifest_valid(jsonb) to authenticated, service_role;
alter table public.encyclopedia_books add constraint encyclopedia_book_reader_manifest_valid
  check (reader_manifest is null or (mime_type = 'application/pdf' and public.bm_library_manifest_valid(reader_manifest)));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('encyclopedia-book-pages', 'encyclopedia-book-pages', false, 2097152, array['application/zip']);

create policy bm_encyclopedia_pages_read on storage.objects for select to authenticated using (
  bucket_id = 'encyclopedia-book-pages' and (
    (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
    or (
      (select public.bm_has_permission('encyclopedia', 1))
      and exists (select 1 from public.encyclopedia_books b
        where b.id::text = split_part(storage.objects.name, '/', 1)
          and not b.is_archived and b.reader_manifest is not null)
    )
  )
);
create policy bm_encyclopedia_pages_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'encyclopedia-book-pages'
  and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
  and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9]{6}[.]zip$'
  and not exists (select 1 from public.encyclopedia_books b where b.id::text = split_part(storage.objects.name, '/', 1))
);
create policy bm_encyclopedia_pages_cleanup on storage.objects for delete to authenticated using (
  bucket_id = 'encyclopedia-book-pages'
  and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
  and not exists (select 1 from public.encyclopedia_books b where b.id::text = split_part(storage.objects.name, '/', 1))
);
notify pgrst, 'reload schema';
