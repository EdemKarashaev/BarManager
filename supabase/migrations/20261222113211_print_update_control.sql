-- Remote control is deliberately limited to signed Print Service updates.
begin;
create table if not exists bar_manager_print_private.print_update_state (
  device_id uuid primary key references bar_manager_print_private.print_devices(id) on delete cascade,
  launcher_seen_at timestamptz not null default now(),
  launcher_version text not null,
  automatic_enabled boolean not null default false,
  phase text not null default 'idle',
  checked_at timestamptz,
  target_version text,
  detail text,
  request_id uuid,
  request_kind text check (request_kind in ('check','install')),
  requested_at timestamptz,
  requested_by uuid,
  request_status text check (request_status in ('pending','running','done','expired')),
  started_at timestamptz,
  finished_at timestamptz
);
alter table bar_manager_print_private.print_update_state enable row level security;
revoke all on bar_manager_print_private.print_update_state from public, anon, authenticated;

create or replace function public.bm_print_update_admin_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.bm_is_admin() is not true
     or public.bm_has_permission('labels',2) is not true then
    raise exception 'Только для администратора';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'device_id',d.id,'device_name',d.device_name,'app_version',d.app_version,
    'launcher_version',s.launcher_version,'launcher_seen_at',s.launcher_seen_at,
    'automatic_enabled',s.automatic_enabled,'phase',s.phase,'checked_at',s.checked_at,
    'target_version',s.target_version,'detail',s.detail,'request_kind',s.request_kind,
    'request_status',case
      when s.request_status='pending' and s.requested_at < clock_timestamp()-interval '15 minutes' then 'expired'
      when s.request_status='running' and s.started_at < clock_timestamp()-interval '20 minutes' then 'expired'
      else s.request_status end,
    'requested_at',s.requested_at
  ) order by d.device_name)
  from bar_manager_print_private.print_devices d
  join public.order_locations l on l.id=d.location_id and l.is_active
  left join bar_manager_print_private.print_update_state s on s.device_id=d.id
  where d.is_active and d.revoked_at is null),'[]'::jsonb);
end $$;

create or replace function public.bm_print_update_request(p_device_id uuid,p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid:=gen_random_uuid(); v_now timestamptz:=clock_timestamp();
begin
  if auth.uid() is null or public.bm_is_admin() is not true
     or public.bm_has_permission('labels',2) is not true then
    raise exception 'Только для администратора';
  end if;
  if p_kind is null or p_kind not in ('check','install') then
    raise exception 'Недопустимая команда';
  end if;
  -- Same device row lock ordering as exchange; serializes revoke/request/poll.
  perform 1 from bar_manager_print_private.print_devices d
    join public.order_locations l on l.id=d.location_id and l.is_active
    where d.id=p_device_id and d.is_active and d.revoked_at is null
    for update of d;
  if not found then raise exception 'Активное устройство не найдено'; end if;
  update bar_manager_print_private.print_update_state s set
    request_id=v_id,request_kind=p_kind,requested_by=auth.uid(),
    requested_at=v_now,request_status='pending',started_at=null,finished_at=null
  where s.device_id=p_device_id and s.launcher_seen_at>v_now-interval '90 seconds'
    and (s.request_status is null or s.request_status in ('done','expired')
      or (s.request_status='pending' and s.requested_at<v_now-interval '15 minutes')
      or (s.request_status='running' and s.started_at<v_now-interval '20 minutes'));
  if not found then raise exception 'Launcher не в сети, не обновлён или команда уже выполняется'; end if;
  return jsonb_build_object('ok',true,'request_id',v_id);
end $$;

create or replace function public.bm_print_update_exchange(
  p_device_token text,p_launcher_version text,p_automatic_enabled boolean,
  p_phase text,p_checked_at timestamptz,p_target_version text,p_detail text,
  p_request_id uuid,p_done boolean,p_accept boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_device uuid; v_cmd uuid; v_kind text; v_now timestamptz:=clock_timestamp();
begin
  if p_device_token is null or p_device_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Недействительный токен устройства';
  end if;
  if p_launcher_version is null or p_launcher_version !~ '^[0-9]+\.[0-9]+\.[0-9]+$'
    or length(p_launcher_version)>30 or p_phase is null
    or p_phase not in ('idle','disabled','checking','downloading','available','up_to_date','waiting_print','installing','updated','failed','rolled_back')
    or (p_target_version is not null and (length(p_target_version)>30 or p_target_version !~ '^[0-9]+\.[0-9]+\.[0-9]+$')) then
    raise exception 'Некорректный статус Launcher';
  end if;
  select d.id into v_device from bar_manager_print_private.print_devices d
  join public.order_locations l on l.id=d.location_id and l.is_active
  where d.token_hash=encode(extensions.digest(p_device_token,'sha256'),'hex')
  and d.is_active and d.revoked_at is null for update of d;
  if not found then raise exception 'Устройство не авторизовано'; end if;

  insert into bar_manager_print_private.print_update_state
    (device_id,launcher_seen_at,launcher_version,automatic_enabled,phase,checked_at,target_version,detail)
  values(v_device,v_now,p_launcher_version,coalesce(p_automatic_enabled,false),p_phase,p_checked_at,p_target_version,left(p_detail,400))
  on conflict(device_id) do update set
    launcher_seen_at=excluded.launcher_seen_at,launcher_version=excluded.launcher_version,
    automatic_enabled=excluded.automatic_enabled, phase=excluded.phase,
    checked_at=coalesce(excluded.checked_at,print_update_state.checked_at),
    target_version=excluded.target_version, detail=excluded.detail;

  if p_done is true and p_request_id is not null then
    update bar_manager_print_private.print_update_state set request_status='done',finished_at=v_now
      where device_id=v_device and request_id=p_request_id and request_status='running';
  end if;

  update bar_manager_print_private.print_update_state set request_status='expired',finished_at=v_now
    where device_id=v_device and (
      (request_status='pending' and requested_at<v_now-interval '15 minutes')
      or (request_status='running' and started_at<v_now-interval '20 minutes'));
  if p_accept is true then
    update bar_manager_print_private.print_update_state set request_status='running',started_at=v_now
      where device_id=v_device and request_status='pending'
      returning request_id,request_kind into v_cmd,v_kind;
  end if;
  return jsonb_build_object('ok',true,'request_id',v_cmd,'request_kind',v_kind);
end $$;

revoke all on function public.bm_print_update_admin_list() from public,anon,authenticated;
revoke all on function public.bm_print_update_request(uuid,text) from public,anon,authenticated;
revoke all on function public.bm_print_update_exchange(text,text,boolean,text,timestamptz,text,text,uuid,boolean,boolean) from public,anon,authenticated;
grant execute on function public.bm_print_update_admin_list() to authenticated;
grant execute on function public.bm_print_update_request(uuid,text) to authenticated;
grant execute on function public.bm_print_update_exchange(text,text,boolean,text,timestamptz,text,text,uuid,boolean,boolean) to anon,authenticated;
commit;
