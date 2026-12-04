create table bar_manager_push_private.staff_announcement_batches (
    id uuid primary key,
    sender_id uuid references auth.users(id) on delete set null,
    recipient_id uuid references auth.users(id) on delete set null,
    title text not null,
    message text not null,
    recipient_count integer not null default 0
);

create table public.bm_staff_announcements (
    batch_id uuid not null references bar_manager_push_private.staff_announcement_batches(id),
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null,
    message text not null,
    is_read boolean not null default false,
    created_at timestamptz not null default now(),
    primary key (batch_id, user_id)
);

create index bm_staff_announcements_unread_idx
    on public.bm_staff_announcements (user_id, created_at desc, batch_id)
    where not is_read;

create index bm_staff_announcements_user_idx on public.bm_staff_announcements (user_id);

alter table public.bm_staff_announcements enable row level security;
revoke all on public.bm_staff_announcements from public, anon, authenticated;
grant select, update (is_read) on public.bm_staff_announcements to authenticated;

create policy staff_announcements_read_own on public.bm_staff_announcements
    for select to authenticated using (user_id = (select auth.uid()));

create policy staff_announcements_mark_own_read on public.bm_staff_announcements
    for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()) and is_read);

create function public.bm_send_staff_announcement(
    p_request_id uuid, p_recipient_id uuid, p_title text, p_message text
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
        (id, sender_id, recipient_id, title, message)
    values (p_request_id, sender, null, subject, content)
    on conflict (id) do nothing;

    if not found then
        select * into batch
        from bar_manager_push_private.staff_announcement_batches b
        where b.id = p_request_id;

        if batch.sender_id is distinct from sender
            or batch.recipient_id is distinct from p_recipient_id
            or batch.title is distinct from subject
            or batch.message is distinct from content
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

    -- Keep private message content in the authenticated inbox.
    begin
        perform net.http_post(
            url := 'https://exp.host/--/api/v2/push/send',
            headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
            body := jsonb_build_array(jsonb_build_object(
                'to', d.token,
                'title', 'Bar Manager',
                'body', 'Новое оповещение от администратора',
                'sound', 'default',
                'channelId', 'admin-events',
                'priority', 'high',
                'data', jsonb_build_object('type', 'staff_notification')
            )),
            timeout_milliseconds := 5000
        )
        from public.bm_update_devices d
        join public.bm_staff_announcements a on a.user_id = d.user_id
        where a.batch_id = p_request_id
          and d.token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$';
    exception when others then
        raise warning 'Staff announcement push enqueue failed, SQLSTATE %', sqlstate;
    end;

    return sent_count;
end;
$function$;

revoke all on function public.bm_send_staff_announcement(uuid, uuid, text, text)
    from public, anon, authenticated;
grant execute on function public.bm_send_staff_announcement(uuid, uuid, text, text)
    to authenticated;
