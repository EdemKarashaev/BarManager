alter table bar_manager_push_private.staff_announcement_batches
    add column force_sound boolean not null default false;

alter table public.bm_update_devices
    add column staff_quiet_push_ready boolean not null default false;

create function public.bm_set_staff_quiet_push_ready(p_token text, p_ready boolean)
returns void
language sql
security definer
set search_path = ''
as $function$
    update public.bm_update_devices
    set staff_quiet_push_ready = coalesce(p_ready, false)
    where token = p_token and user_id = (select auth.uid());
$function$;

revoke all on function public.bm_set_staff_quiet_push_ready(text, boolean)
    from public, anon, authenticated;
grant execute on function public.bm_set_staff_quiet_push_ready(text, boolean)
    to authenticated;

create function public.bm_send_staff_announcement(
    p_request_id uuid, p_recipient_id uuid, p_title text, p_message text, p_force_sound boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
    sender uuid := auth.uid();
    subject text := btrim(p_title);
    content text := btrim(p_message);
    batch bar_manager_push_private.staff_announcement_batches%rowtype;
    sent_count integer;
    force_sound boolean := coalesce(p_force_sound, false);
    sent_local timestamp := statement_timestamp() at time zone 'Europe/Moscow';
    silent boolean := not force_sound
        and (sent_local::time >= time '22:00' or sent_local::time < time '09:00');
    push_expiration bigint;
begin
    if sender is null or not coalesce(public.bm_is_admin(), false) or not exists (
        select 1 from auth.users u
        where u.id = sender and u.deleted_at is null
          and (u.banned_until is null or u.banned_until <= now())
    ) then
        raise exception 'Доступ только для администратора' using errcode = '42501';
    end if;

    if p_request_id is null or subject is null or content is null
        or length(subject) not between 1 and 100
        or length(content) not between 1 and 1000
        or subject !~ '[^[:space:]]' or content !~ '[^[:space:]]'
    then
        raise exception 'Укажите заголовок и текст оповещения' using errcode = '22023';
    end if;

    insert into bar_manager_push_private.staff_announcement_batches
        (id, sender_id, recipient_id, title, message, force_sound)
    values (p_request_id, sender, null, subject, content, force_sound)
    on conflict (id) do nothing;

    if not found then
        select * into batch
        from bar_manager_push_private.staff_announcement_batches b
        where b.id = p_request_id;

        if batch.sender_id is distinct from sender
            or batch.recipient_id is distinct from p_recipient_id
            or batch.title is distinct from subject
            or batch.message is distinct from content
            or batch.force_sound is distinct from force_sound
        then
            raise exception 'Запрос уже использован для другого оповещения' using errcode = '22023';
        end if;
        return batch.recipient_count;
    end if;

    insert into public.bm_staff_announcements (batch_id, user_id, title, message)
    select p_request_id, u.id, subject, content
    from public.profiles p
    join public.roles r on r.id = p.role_id
    join auth.users u on u.id = p.id
    where (p_recipient_id is null or u.id = p_recipient_id)
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now());

    get diagnostics sent_count = row_count;
    if sent_count = 0 then
        raise exception 'Нет активных получателей' using errcode = '22023';
    end if;

    update bar_manager_push_private.staff_announcement_batches
    set recipient_id = p_recipient_id, recipient_count = sent_count
    where id = p_request_id;

    -- An offline device must not sound a delayed daytime push after quiet hours start.
    if not silent and not force_sound then
        push_expiration := extract(epoch from (
            (sent_local::date + time '22:00') at time zone 'Europe/Moscow'
        ))::bigint;
    end if;

    -- Keep private message content in the authenticated inbox.
    begin
        perform net.http_post(
            url := 'https://exp.host/--/api/v2/push/send',
            headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
            body := jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
                'to', d.token,
                'title', 'Bar Manager',
                'body', 'Новое оповещение от администратора',
                'sound', case when not silent then 'default' end,
                'channelId', case when silent then 'staff-announcements-quiet' else 'admin-events' end,
                'priority', 'high',
                'expiration', push_expiration,
                'data', jsonb_build_object('type', 'staff_notification', 'silent', silent)
            ))),
            timeout_milliseconds := 5000
        )
        from public.bm_update_devices d
        join public.bm_staff_announcements a on a.user_id = d.user_id
        where a.batch_id = p_request_id
          and (not silent or d.staff_quiet_push_ready)
          and d.token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$';
    exception when others then
        raise warning 'Staff announcement push enqueue failed, SQLSTATE %', sqlstate;
    end;

    return sent_count;
end;
$function$;

revoke all on function public.bm_send_staff_announcement(uuid, uuid, text, text, boolean)
    from public, anon, authenticated;
grant execute on function public.bm_send_staff_announcement(uuid, uuid, text, text, boolean)
    to authenticated;

-- Existing web and Android builds use the four-argument endpoint.
create or replace function public.bm_send_staff_announcement(
    p_request_id uuid, p_recipient_id uuid, p_title text, p_message text
)
returns integer
language sql
security invoker
set search_path = ''
as $function$
    select public.bm_send_staff_announcement(p_request_id, p_recipient_id, p_title, p_message, false);
$function$;
