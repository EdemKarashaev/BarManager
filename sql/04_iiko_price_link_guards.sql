create table bar_manager_orders_private.iiko_supplier_aliases (
    supplier_id uuid not null references public.order_suppliers(id) on delete cascade,
    inn text not null check (inn ~ '^([0-9]{10}|[0-9]{12})$'),
    primary key (supplier_id, inn)
);

alter table bar_manager_orders_private.iiko_supplier_aliases enable row level security;
revoke all on bar_manager_orders_private.iiko_supplier_aliases from public, anon, authenticated;

-- Exact catalog supplier ↔ legal entity matches in the bar's iiko export.
insert into bar_manager_orders_private.iiko_supplier_aliases (supplier_id, inn)
select s.id, a.inn
from public.order_suppliers s
join (values
    ('цб', '7825107438'),
    ('неско', '7806045105'),
    ('аст', '7825117323'),
    ('метро', '7704218694'),
    ('бирритейл', '7805678377'),
    ('лудинг', '7810027596'),
    ('биринсайдерс', '7810740976'),
    ('невский синдикат', '7811122010'),
    ('ип кошелева', '781139961347'),
    ('комплекс бар', '7811636745'),
    ('фест', '7816260581'),
    ('аквилон', '7839044957'),
    ('af brew', '7839064872'),
    ('рестинтернешнл', '7839432861'),
    ('алефтрейд', '7841502844'),
    ('агробар', '9718237250'),
    ('руст', '7703058663')
) as a(name, inn) on lower(trim(s.name)) = a.name
where s.is_active;

create or replace function public.bm_orders_iiko_prices_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null or public.order_is_admin() is not true then
        raise exception 'Только для администратора заказов';
    end if;

    return jsonb_build_object(
        'suppliers', coalesce((
            select jsonb_agg(a order by a.supplier_id, a.inn)
            from bar_manager_orders_private.iiko_supplier_aliases a
        ), '[]'::jsonb),
        'links', coalesce((
            select jsonb_agg(to_jsonb(m))
            from bar_manager_orders_private.iiko_price_links m
            join public.order_products p on p.id = m.product_id and p.supplier_id = m.supplier_id
            join public.order_suppliers s on s.id = p.supplier_id
            where p.is_active and s.is_active
        ), '[]'::jsonb),
        'last', coalesce((
            select jsonb_agg(jsonb_build_object(
                'product_id', d.product_id, 'date', d.receipt_date, 'price', d.price::text
            ))
            from bar_manager_orders_private.iiko_price_dates d
            join public.order_products p on p.id = d.product_id and p.supplier_id = d.supplier_id
        ), '[]'::jsonb)
    );
end;
$$;

create or replace function public.bm_orders_iiko_prices_apply(p_links jsonb, p_prices jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_link record;
    v_price record;
    v_product public.order_products%rowtype;
    v_previous bar_manager_orders_private.iiko_price_dates%rowtype;
    v_updated integer := 0;
begin
    if auth.uid() is null or public.order_is_admin() is not true then
        raise exception 'Только для администратора заказов';
    end if;
    if jsonb_typeof(p_links) is distinct from 'array' or jsonb_typeof(p_prices) is distinct from 'array'
        or jsonb_array_length(p_links) > 2000 or jsonb_array_length(p_prices) > 2000
    then
        raise exception 'Некорректный пакет импортируемых цен';
    end if;

    -- Same lock as catalog edits and order submission.
    perform pg_advisory_xact_lock(771027, 1);

    for v_link in
        select * from jsonb_to_recordset(p_links)
        as x(source_key text, product_id uuid, supplier_id uuid, previous_product_id uuid, confirmed boolean)
    loop
        if v_link.source_key is null or length(v_link.source_key) not between 2 and 400 then
            raise exception 'Некорректная связь с позицией iiko';
        end if;
        if (
            select m.product_id
            from bar_manager_orders_private.iiko_price_links m
            join public.order_products p on p.id = m.product_id and p.supplier_id = m.supplier_id
            join public.order_suppliers s on s.id = p.supplier_id
            where m.source_key = v_link.source_key and p.is_active and s.is_active
        ) is distinct from v_link.previous_product_id then
            raise exception 'Связи изменились. Загрузите файл заново.';
        end if;

        if v_link.product_id is null then
            delete from bar_manager_orders_private.iiko_price_links where source_key = v_link.source_key;
        else
            if not exists (
                select 1 from public.order_products p join public.order_suppliers s on s.id = p.supplier_id
                where p.id = v_link.product_id and s.id = v_link.supplier_id and p.is_active and s.is_active
            ) then
                raise exception 'Товар или поставщик изменились. Загрузите файл заново.';
            end if;
            if v_link.confirmed is not true then
                raise exception 'Подтвердите связь в новой версии импорта.';
            end if;
            if not exists (
                select 1 from bar_manager_orders_private.iiko_supplier_aliases a
                where a.supplier_id = v_link.supplier_id
                  and a.inn = v_link.source_key::jsonb->>0
            ) then
                raise exception 'Поставщик из iiko не совпадает с поставщиком товара.';
            end if;
            insert into bar_manager_orders_private.iiko_price_links (source_key, product_id, supplier_id)
            values (v_link.source_key, v_link.product_id, v_link.supplier_id)
            on conflict (source_key) do update
                set product_id = excluded.product_id, supplier_id = excluded.supplier_id;
        end if;
    end loop;

    for v_price in
        select * from jsonb_to_recordset(p_prices)
        as x(product_id uuid, supplier_id uuid, expected_price numeric, price numeric, date date, source_keys text[])
        order by product_id
    loop
        if v_price.date is null or v_price.date < date '2000-01-01'
            or v_price.date > timezone('Europe/Moscow', now())::date
            or v_price.price is null or v_price.price <= 0 or v_price.price > 9999999999.99
            or v_price.price <> round(v_price.price, 2)
        then
            raise exception 'Недопустимая дата или цена поставки';
        end if;
        select p.* into v_product from public.order_products p
        join public.order_suppliers s on s.id = p.supplier_id
        where p.id = v_price.product_id and s.id = v_price.supplier_id and p.is_active and s.is_active
        for update of p;
        if not found or v_product.unit_price is distinct from v_price.expected_price then
            raise exception 'Каталог изменился. Загрузите файл заново.';
        end if;
        if coalesce(cardinality(v_price.source_keys), 0) = 0 or exists (
            select 1 from unnest(v_price.source_keys) as k(source_key)
            left join bar_manager_orders_private.iiko_price_links m
              on m.source_key = k.source_key and m.product_id = v_product.id and m.supplier_id = v_price.supplier_id
            left join bar_manager_orders_private.iiko_supplier_aliases a
              on a.supplier_id = m.supplier_id and a.inn = m.source_key::jsonb->>0
            where a.inn is null
        ) then
            raise exception 'Проверьте подтверждённые строки iiko для этой цены.';
        end if;

        select * into v_previous from bar_manager_orders_private.iiko_price_dates
        where product_id = v_product.id and supplier_id = v_price.supplier_id;
        if found and v_previous.receipt_date >= v_price.date then
            raise exception 'Цена за эту дату уже проверена или есть более свежая. Загрузите файл заново.';
        end if;

        insert into bar_manager_orders_private.iiko_price_dates (product_id, supplier_id, receipt_date, price)
        values (v_product.id, v_price.supplier_id, v_price.date, v_price.price)
        on conflict (product_id) do update set supplier_id = excluded.supplier_id,
            receipt_date = excluded.receipt_date, price = excluded.price, imported_at = now();

        if v_product.unit_price is distinct from v_price.price then
            perform public.bm_orders_catalog_edit('product', v_product.id, v_price.price, v_price.supplier_id);
            v_updated := v_updated + 1;
        end if;
    end loop;

    return jsonb_build_object('updated', v_updated, 'state', public.bm_orders_iiko_prices_state());
end;
$$;
