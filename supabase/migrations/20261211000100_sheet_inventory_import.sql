create table public.inventory_sheet_links (
 source_key text primary key,
 item_id uuid not null unique references public.inventory_transfer_items(id),
 payload jsonb not null
);
alter table public.inventory_sheet_links enable row level security;
revoke all on public.inventory_sheet_links from public, anon, authenticated;
grant select,insert on public.inventory_sheet_links to service_role;

create function public.import_sheet_inventory_transfer(p_row jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 k text := p_row->>'key';
 src text := case p_row->>'sender' when 'Север' then 'Озерки' when 'Остров' then 'Васька' else p_row->>'sender' end;
 dst text := case p_row->>'recipient' when 'Север' then 'Озерки' when 'Остров' then 'Васька' else p_row->>'recipient' end;
 d date := (p_row->>'date')::date;
 q numeric := (p_row->>'quantity')::numeric;
 accepted boolean := coalesce((p_row->>'accepted')::boolean,false);
 received numeric := coalesce((p_row->>'received')::numeric,q);
 comment_text text := nullif(btrim(p_row->>'comment'),'');
 f uuid; t uuid; product uuid; author_id uuid; recipient_id uuid;
 item uuid; transfer uuid; matches uuid[]; old_payload jsonb; st text;
begin
 if k is null or length(k)>200 or d is null or q is null or q<=0 or q>99999999999 or received<0 or received>99999999999 or length(comment_text)>500 then
 raise exception 'Invalid sheet row'; end if;
 if src='Хэппи' or dst='Хэппи' or src=dst then raise exception 'Excluded route'; end if;
 perform pg_catalog.pg_advisory_xact_lock(735102);
 select item_id,payload into item,old_payload from public.inventory_sheet_links where source_key=k;
 if found then
 if old_payload - 'accepted' - 'received' is distinct from p_row - 'accepted' - 'received' then raise exception 'Linked source changed; review manually'; end if;
 else
 select id into strict f from public.order_locations where name=src and is_active;
 select id into strict t from public.order_locations where name=dst and is_active;
 select id into strict product from public.inventory_nomenclature where name=p_row->>'product' and is_active;
 select user_id into strict author_id from public.order_user_access where location_id=f;
 select user_id into strict recipient_id from public.order_user_access where location_id=t;
 select array_agg(i.id) into matches from public.inventory_transfer_items i join public.inventory_transfers x on x.id=i.transfer_id
 where x.from_location_id=f and x.to_location_id=t and i.nomenclature_id=product and i.sent_quantity=q
 and (x.sent_at at time zone 'Europe/Moscow')::date=d and x.status not in ('draft','cancelled');
 if coalesce(cardinality(matches),0)>1 then raise exception 'Ambiguous existing transfer'; end if;
 if cardinality(matches)=1 then
 item:=matches[1];
 else
 st:=case when accepted then 'completed' else 'pending_receipt' end;
 insert into public.inventory_transfers(from_location_id,to_location_id,created_by,status,sent_at,completed_at,sender_comment)
 values(f,t,author_id,st,d::timestamp at time zone 'Europe/Moscow',case when accepted then now() end,comment_text) returning id into transfer;
 insert into public.inventory_transfer_items(transfer_id,nomenclature_id,sent_quantity,received_quantity,agreed_quantity)
 values(transfer,product,q,case when accepted then received end,case when accepted then received end) returning id into item;
 insert into public.inventory_transfer_history(transfer_id,user_id,action,new_status,details)
 values(transfer,author_id,'sheet_import',st,jsonb_build_object('source_key',k));
 if not accepted then
 insert into public.inventory_notifications(user_id,transfer_id,notification_type,title,message)
 values(recipient_id,transfer,'incoming_transfer','Новое перемещение',concat(d,' · ',src,' · ',p_row->>'product',' · ',q,' · ',comment_text));
 end if;
 end if;
 insert into public.inventory_sheet_links values(k,item,p_row);
 end if;
 return (select jsonb_build_object('item_id',i.id,'transfer_id',x.id,'status',x.status,'received',i.received_quantity,'agreed',i.agreed_quantity) from public.inventory_transfer_items i join public.inventory_transfers x on x.id=i.transfer_id where i.id=item);
end;
$$;
revoke all on function public.import_sheet_inventory_transfer(jsonb) from public,anon,authenticated;
grant execute on function public.import_sheet_inventory_transfer(jsonb) to service_role;
