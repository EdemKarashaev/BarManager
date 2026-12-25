-- An interrupted permanent deletion remains hidden and can be retried.
alter table public.encyclopedia_books
  add column delete_pending boolean not null default false,
  add constraint encyclopedia_book_pending_delete_archived
    check (not delete_pending or is_archived);

grant update(delete_pending), delete on public.encyclopedia_books to authenticated;

create policy bm_encyclopedia_books_delete on public.encyclopedia_books
  for delete to authenticated using (
    delete_pending and is_archived
    and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
  );

-- Keep the existing unlinked-file cleanup policies. Only administrators may
-- remove linked objects after the associated book has been marked for deletion.
create policy bm_encyclopedia_books_storage_delete_pending on storage.objects
  for delete to authenticated using (
    bucket_id = 'encyclopedia-books'
    and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
    and exists (
      select 1 from public.encyclopedia_books b
      where b.storage_path = storage.objects.name and b.delete_pending and b.is_archived
    )
  );

create policy bm_encyclopedia_pages_delete_pending on storage.objects
  for delete to authenticated using (
    bucket_id = 'encyclopedia-book-pages'
    and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
    and exists (
      select 1 from public.encyclopedia_books b
      where b.id::text = split_part(storage.objects.name, '/', 1) and b.delete_pending and b.is_archived
    )
  );

-- Once removal has begun, restoration could publish a partially deleted book.
-- Before deleting metadata, ensure both private buckets have been cleaned via
-- the Storage API. This trigger only reads storage metadata; it never deletes it.
create function public.bm_library_guard_permanent_delete()
returns trigger language plpgsql security invoker
set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.delete_pending and (not new.delete_pending or not new.is_archived) then
      raise exception 'Нельзя восстановить книгу, удаление которой уже началось.';
    end if;
    return new;
  end if;
  if not old.delete_pending or not old.is_archived then
    raise exception 'Сначала необходимо отметить книгу для удаления.';
  end if;
  if exists (
    select 1 from storage.objects o
    where (o.bucket_id = 'encyclopedia-books' and o.name = old.storage_path)
       or (o.bucket_id = 'encyclopedia-book-pages' and split_part(o.name, '/', 1) = old.id::text)
  ) then
    raise exception 'Файлы книги ещё не удалены. Повторите операцию.';
  end if;
  return old;
end;
$$;
revoke all on function public.bm_library_guard_permanent_delete() from public, anon, authenticated;
create trigger bm_encyclopedia_guard_permanent_delete
  before update or delete on public.encyclopedia_books
  for each row execute function public.bm_library_guard_permanent_delete();

notify pgrst, 'reload schema';

