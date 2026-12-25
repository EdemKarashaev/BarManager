-- Store large originals as bounded private objects, without altering the project plan.
alter table public.encyclopedia_books
  drop constraint encyclopedia_books_size_bytes_check,
  add constraint encyclopedia_books_size_bytes_check
    check (size_bytes between 1 and 209715200 and (size_bytes <= 52428800 or mime_type = 'application/pdf'));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('encyclopedia-original-parts', 'encyclopedia-original-parts', false, 4194304, array['application/octet-stream']);

create policy bm_encyclopedia_original_parts_read on storage.objects for select to authenticated using (
  bucket_id = 'encyclopedia-original-parts' and (
    (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
    or (
      (select public.bm_has_permission('encyclopedia', 1))
      and exists (select 1 from public.encyclopedia_books b
        where b.id::text = split_part(storage.objects.name, '/', 1)
          and not b.is_archived and b.size_bytes > 52428800)
    )
  )
);
create policy bm_encyclopedia_original_parts_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'encyclopedia-original-parts'
  and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
  and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9]{6}[.]bin$'
  and not exists (select 1 from public.encyclopedia_books b where b.id::text = split_part(storage.objects.name, '/', 1))
);
create policy bm_encyclopedia_original_parts_delete on storage.objects for delete to authenticated using (
  bucket_id = 'encyclopedia-original-parts'
  and (select public.bm_is_admin() and public.bm_has_permission('encyclopedia', 2))
  and not exists (select 1 from public.encyclopedia_books b
    where b.id::text = split_part(storage.objects.name, '/', 1)
      and not (b.delete_pending and b.is_archived))
);

create or replace function public.bm_library_guard_permanent_delete()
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
       or (o.bucket_id in ('encyclopedia-book-pages', 'encyclopedia-original-parts') and split_part(o.name, '/', 1) = old.id::text)
  ) then
    raise exception 'Файлы книги ещё не удалены. Повторите операцию.';
  end if;
  return old;
end;
$$;

notify pgrst, 'reload schema';
