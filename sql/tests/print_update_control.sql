-- Integration test: all fixture writes are rolled back in a subtransaction.
do $test$
declare v_location uuid; v_device uuid:=gen_random_uuid(); v_request uuid:=gen_random_uuid(); v_token text:=encode(extensions.gen_random_bytes(32),'hex'); v_result jsonb; v_status text;
begin
  begin
    select l.id into v_location from public.order_locations l where l.is_active and not exists
      (select 1 from bar_manager_print_private.print_devices d where d.location_id=l.id and d.is_active) limit 1;
    if v_location is null then raise exception 'No test location'; end if;
    insert into bar_manager_print_private.print_devices(id,location_id,device_name,printer_name,token_hash,is_active,app_version,last_seen_at,created_at)
      values(v_device,v_location,'REMOTE_UPDATE_TEST_ROLLBACK','TEST',encode(extensions.digest(v_token,'sha256'),'hex'),true,'0.9.5',now(),now());
    v_result:=public.bm_print_update_exchange(v_token,'0.9.5',false,'disabled',null,null,null,null,false,true);
    if v_result->>'request_id' is not null then raise exception 'Unexpected request'; end if;
    update bar_manager_print_private.print_update_state set request_id=v_request,request_kind='check',request_status='pending',requested_at=clock_timestamp() where device_id=v_device;
    v_result:=public.bm_print_update_exchange(v_token,'0.9.5',false,'idle',null,null,null,null,false,true);
    if v_result->>'request_id' is distinct from v_request::text or v_result->>'request_kind' is distinct from 'check' then raise exception 'Command not received'; end if;
    v_result:=public.bm_print_update_exchange(v_token,'0.9.5',false,'checking',now(),null,null,v_request,false,true);
    if v_result->>'request_id' is not null then raise exception 'Duplicate command'; end if;
    v_result:=public.bm_print_update_exchange(v_token,'0.9.5',false,'available',now(),'0.9.6',null,v_request,true,true);
    select request_status into v_status from bar_manager_print_private.print_update_state where device_id=v_device;
    if v_status is distinct from 'done' then raise exception 'Completion not acknowledged'; end if;
    begin
      perform public.bm_print_update_exchange(repeat('0',64),'0.9.5',false,'idle',null,null,null,null,false,true);
      raise exception 'Invalid token accepted';
    exception when others then
      if sqlerrm <> 'Устройство не авторизовано' then raise; end if;
    end;
    begin
      perform public.bm_print_update_request(v_device,'install');
      raise exception 'Unauthenticated admin accepted';
    exception when others then
      if sqlerrm <> 'Только для администратора' then raise; end if;
    end;
    raise exception using message='ROLLBACK_TEST_SUCCESS',errcode='P0001';
  exception when others then
    if sqlerrm <> 'ROLLBACK_TEST_SUCCESS' then raise; end if;
    raise notice 'Remote update exchange, completion, duplicate and auth checks passed; all fixture changes rolled back';
  end;
end $test$;
select count(*)=0 as fixture_removed from bar_manager_print_private.print_devices where device_name='REMOTE_UPDATE_TEST_ROLLBACK';
