alter table public.recipe_sections add column bulk_archived_at timestamptz;

create function public.bm_recipe_sections_reorder(
    p_is_archived boolean,
    p_expected_ids bigint[],
    p_section_ids bigint[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_current bigint[];
begin
    if auth.uid() is null or public.bm_is_admin() is not true then
        raise exception 'Только для администратора';
    end if;
    if p_is_archived is null or p_expected_ids is null or p_section_ids is null then
        raise exception 'Укажите порядок разделов';
    end if;

    lock table public.recipe_sections in share row exclusive mode;
    select coalesce(array_agg(id order by sort_order, name, id), '{}'::bigint[])
    into v_current
    from public.recipe_sections
    where is_archived = p_is_archived;

    if v_current is distinct from p_expected_ids then
        raise exception 'Порядок разделов изменился. Обновите список.';
    end if;
    if cardinality(v_current) <> cardinality(p_section_ids)
        or (select array_agg(id order by id) from unnest(v_current) as v(id))
            is distinct from (select array_agg(id order by id) from unnest(p_section_ids) as v(id))
    then
        raise exception 'Список содержит неверные разделы';
    end if;

    update public.recipe_sections s
    set sort_order = (v.position - 1)::integer
    from unnest(p_section_ids) with ordinality as v(id, position)
    where s.id = v.id and s.sort_order is distinct from (v.position - 1)::integer;
end;
$$;

create function public.bm_recipe_section_set_archived(
    p_section_id bigint,
    p_is_archived boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_section public.recipe_sections%rowtype;
    v_stamp timestamptz;
    v_changed integer;
begin
    if auth.uid() is null or public.bm_is_admin() is not true then
        raise exception 'Только для администратора';
    end if;
    if p_is_archived is null then
        raise exception 'Укажите действие для раздела';
    end if;

    lock table public.recipe_sections in share row exclusive mode;
    select * into v_section
    from public.recipe_sections
    where id = p_section_id;
    if not found then
        raise exception 'Раздел не найден';
    end if;
    if p_is_archived = v_section.is_archived then
        return 0;
    end if;

    if p_is_archived then
        v_stamp := clock_timestamp();
        update public.recipes
        set archived_at = v_stamp, archived_by = auth.uid(), revision = revision + 1
        where source_sheet = v_section.name and archived_at is null and admin_only is false;
        get diagnostics v_changed = row_count;
    else
        if v_section.bulk_archived_at is null then
            raise exception 'Для раздела из старого архива нет истории переноса карт';
        end if;
        update public.recipes
        set archived_at = null, archived_by = null, revision = revision + 1
        where source_sheet = v_section.name and archived_at = v_section.bulk_archived_at;
        get diagnostics v_changed = row_count;
    end if;

    update public.recipe_sections
    set is_archived = p_is_archived, bulk_archived_at = v_stamp,
        sort_order = (select coalesce(max(s.sort_order), -1) + 1
                      from public.recipe_sections s where s.is_archived = p_is_archived)
    where id = p_section_id;
    return v_changed;
end;
$$;

revoke all on function public.bm_recipe_sections_reorder(boolean, bigint[], bigint[]) from public, anon, authenticated;
revoke all on function public.bm_recipe_section_set_archived(bigint, boolean) from public, anon, authenticated;
grant execute on function public.bm_recipe_sections_reorder(boolean, bigint[], bigint[]) to authenticated;
grant execute on function public.bm_recipe_section_set_archived(bigint, boolean) to authenticated;
