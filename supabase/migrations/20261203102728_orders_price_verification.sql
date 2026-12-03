create table bar_manager_orders_private.order_price_checks (
    product_id uuid primary key references public.order_products(id) on delete cascade,
    supplier_id uuid references public.order_suppliers(id) on delete cascade,
    price numeric not null,
    checked_at timestamptz not null default now(),
    source text not null check (source in ('manual', 'iiko')),
    receipt_date date,
    invoices text[] not null default '{}'
);

alter table bar_manager_orders_private.order_price_checks enable row level security;
revoke all on bar_manager_orders_private.order_price_checks from public, anon, authenticated;

-- Older imports kept the receipt date but did not store the invoice number.
insert into bar_manager_orders_private.order_price_checks
    (product_id, supplier_id, price, checked_at, source, receipt_date)
select d.product_id, d.supplier_id, d.price, d.imported_at, 'iiko', d.receipt_date
from bar_manager_orders_private.iiko_price_dates d
join public.order_products p on p.id = d.product_id and p.supplier_id = d.supplier_id
where p.unit_price = d.price;

create or replace function public.bm_orders_catalog()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_admin boolean;
begin
    perform bar_manager_orders_private.assert_actor();
    v_admin := public.order_is_admin();
    return jsonb_build_object(
        'products', (
            select coalesce(jsonb_agg(
                to_jsonb(p) || jsonb_build_object('unit_price', p.unit_price::text)
                || case when c.product_id is null then '{}'::jsonb
                    else jsonb_build_object('price_check', jsonb_build_object(
                        'checked_at', c.checked_at, 'source', c.source,
                        'receipt_date', c.receipt_date, 'invoices', c.invoices
                    )) end
                order by p.category, p.name
            ), '[]'::jsonb)
            from public.order_products p
            left join bar_manager_orders_private.order_price_checks c
                on v_admin and c.product_id = p.id and c.price = p.unit_price
                and c.supplier_id is not distinct from p.supplier_id
            where p.is_active or v_admin
        ),
        'suppliers', (
            select coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object(
                'minimum_order_amount', s.minimum_order_amount::text
            ) order by s.name), '[]'::jsonb) from public.order_suppliers s
        )
    );
end;
$function$;

create or replace function public.bm_orders_catalog_edit(
    p_kind text, p_id uuid, p_amount numeric, p_supplier uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_product public.order_products%rowtype;
begin
    if auth.uid() is null or public.order_is_admin() is not true then
        raise exception 'Только для администратора';
    end if;
    perform pg_advisory_xact_lock(771027, 1);
    if p_amount is not null and (p_amount < 0 or p_amount > 9999999999.99
        or p_amount <> round(p_amount, 2) or p_amount::text in ('NaN', 'Infinity', '-Infinity'))
    then
        raise exception 'Неверная сумма';
    end if;

    if p_kind = 'supplier' then
        update public.order_suppliers set minimum_order_amount = p_amount, updated_at = now() where id = p_id;
        if not found then raise exception 'Запись не найдена'; end if;
        return;
    end if;
    if p_kind is null or p_kind not in ('product', 'product_price', 'product_supplier') then
        raise exception 'Неверная операция';
    end if;

    select * into v_product from public.order_products where id = p_id for update;
    if not found then raise exception 'Запись не найдена'; end if;
    if p_kind = 'product_price' and v_product.supplier_id is distinct from p_supplier then
        raise exception 'Поставщик изменился. Обновите каталог и повторите.';
    end if;
    if p_kind = 'product_supplier' then
        p_amount := v_product.unit_price;
    end if;

    update public.order_products set unit_price = p_amount, supplier_id = p_supplier, updated_at = now()
    where id = p_id;
    if p_amount is null or v_product.supplier_id is distinct from p_supplier then
        delete from bar_manager_orders_private.order_price_checks where product_id = p_id;
    elsif p_kind = 'product_price' or v_product.unit_price is distinct from p_amount then
        insert into bar_manager_orders_private.order_price_checks (product_id, supplier_id, price, source)
        values (p_id, p_supplier, p_amount, 'manual')
        on conflict (product_id) do update set supplier_id = excluded.supplier_id,
            price = excluded.price, checked_at = now(), source = 'manual', receipt_date = null, invoices = '{}';
    end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.bm_orders_iiko_prices_apply(p_links jsonb, p_prices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_link record;
    v_price record;
    v_product public.order_products%rowtype;
    v_previous bar_manager_orders_private.iiko_price_dates%rowtype;
    v_updated integer := 0;
    v_invoices text[];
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
        as x(product_id uuid, supplier_id uuid, expected_price numeric, price numeric, date date, source_keys text[], invoices text[])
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

        v_invoices := coalesce(v_price.invoices, '{}');
        if cardinality(v_invoices) > 20 or exists (
            select 1 from unnest(v_invoices) as i(reference)
            where i.reference is null or char_length(trim(i.reference)) not between 1 and 160
        ) then
            raise exception 'Некорректные данные накладной';
        end if;

        select * into v_previous from bar_manager_orders_private.iiko_price_dates
        where product_id = v_product.id and supplier_id = v_price.supplier_id;
        if found and v_previous.receipt_date >= v_price.date then
            if v_previous.receipt_date <> v_price.date or v_previous.price <> v_price.price
                or v_product.unit_price is distinct from v_price.price or cardinality(v_invoices) = 0
            then
                raise exception 'Цена за эту дату уже проверена или есть более свежая. Загрузите файл заново.';
            end if;
            update bar_manager_orders_private.order_price_checks
            set invoices = v_invoices, checked_at = now()
            where product_id = v_product.id and supplier_id = v_price.supplier_id
                and price = v_price.price and source = 'iiko' and receipt_date = v_price.date
                and cardinality(invoices) = 0;
            if not found then
                raise exception 'Цена за эту дату уже проверена или есть более свежая. Загрузите файл заново.';
            end if;
            continue;
        end if;

        insert into bar_manager_orders_private.iiko_price_dates (product_id, supplier_id, receipt_date, price)
        values (v_product.id, v_price.supplier_id, v_price.date, v_price.price)
        on conflict (product_id) do update set supplier_id = excluded.supplier_id,
            receipt_date = excluded.receipt_date, price = excluded.price, imported_at = now();

        if v_product.unit_price is distinct from v_price.price then
            update public.order_products set unit_price = v_price.price, updated_at = now() where id = v_product.id;
            v_updated := v_updated + 1;
        end if;

        insert into bar_manager_orders_private.order_price_checks
            (product_id, supplier_id, price, source, receipt_date, invoices)
        values (v_product.id, v_price.supplier_id, v_price.price, 'iiko', v_price.date, v_invoices)
        on conflict (product_id) do update set supplier_id = excluded.supplier_id,
            price = excluded.price, checked_at = now(), source = 'iiko',
            receipt_date = excluded.receipt_date, invoices = excluded.invoices;
    end loop;

    return jsonb_build_object('updated', v_updated, 'checked', jsonb_array_length(p_prices),
        'state', public.bm_orders_iiko_prices_state());
end;
$function$;
