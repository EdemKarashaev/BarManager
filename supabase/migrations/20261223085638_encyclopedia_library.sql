-- Private staff library. No seeded books; only authorized administrators publish.
create table public.encyclopedia_books (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  author text not null default '' check (char_length(author) <= 200),
  description text not null default '' check (char_length(description) <= 4000),
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 255),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 52428800),
  is_archived boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  constraint encyclopedia_book_path_and_type check (
    (mime_type = 'application/pdf' and storage_path = id::text || '.pdf')
    or (mime_type = 'application/epub+zip' and storage_path = id::text || '.epub')
    or (mime_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' and storage_path = id::text || '.docx')
    or (mime_type = 'text/plain' and storage_path = id::text || '.txt')
  )
);

alter table public.encyclopedia_books enable row level security;
revoke all on public.encyclopedia_books from public, anon, authenticated;
grant select, insert on public.encyclopedia_books to authenticated;
grant update(title, author, description, is_archived) on public.encyclopedia_books to authenticated;

create policy bm_encyclopedia_books_read on public.encyclopedia_books
  for select to authenticated using (
    (select public.bm_has_permission('encyclopedia', 1))
    and (not is_archived or (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2)))
  );

create policy bm_encyclopedia_books_insert on public.encyclopedia_books
  for insert to authenticated with check (
    (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
    and created_by = (select auth.uid())
  );

create policy bm_encyclopedia_books_update on public.encyclopedia_books
  for update to authenticated using (
    (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
  ) with check (
    (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('encyclopedia-books', 'encyclopedia-books', false, 52428800, array[
  'application/pdf', 'application/epub+zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'
]);

create policy bm_encyclopedia_books_storage_read on storage.objects
  for select to authenticated using (
    bucket_id = 'encyclopedia-books' and (
      (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
      or (
        (select public.bm_has_permission('encyclopedia', 1))
        and exists (
          select 1 from public.encyclopedia_books b
          where b.storage_path = storage.objects.name and not b.is_archived
        )
      )
    )
  );

create policy bm_encyclopedia_books_storage_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'encyclopedia-books'
    and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](pdf|epub|docx|txt)$'
  );

-- Allow incomplete upload cleanup, not deletion of a linked book.
create policy bm_encyclopedia_books_storage_cleanup on storage.objects
  for delete to authenticated using (
    bucket_id = 'encyclopedia-books'
    and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
    and not exists (
      select 1 from public.encyclopedia_books b where b.storage_path = storage.objects.name
    )
  );

notify pgrst, 'reload schema';
