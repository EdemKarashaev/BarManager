create extension if not exists pg_net;

create schema bar_manager_push_private;
revoke all on schema bar_manager_push_private from public, anon, authenticated;

create function bar_manager_push_private.notify_administrators()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
    event_kind text := tg_argv[0];
    push_title text;
    push_body text;
begin
    case event_kind
        when 'staff_registration' then
            push_title := 'Новая заявка сотрудника';
            push_body := 'Откройте Bar Manager, чтобы рассмотреть заявку.';
        when 'order_submitted' then
            if auth.uid() is distinct from new.created_by
                or not exists (
                    select 1
                    from public.profiles p
                    join public.roles r on r.id = p.role_id
                    where p.id = new.created_by
                      and r."Name" in ('Bartender', 'JUNIOR_BARTENDER')
                )
            then
                return new;
            end if;

            push_title := 'Бармен отправил заказ';
            push_body := 'Новый заказ ожидает проверки в Bar Manager.';
        when 'recipe_photo_submitted' then
            push_title := 'Предложена замена фото ТТК';
            push_body := 'Новая фотография ожидает модерации в Bar Manager.';
        else
            raise exception 'Unsupported Bar Manager push event';
    end case;

    perform net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
        body := jsonb_build_array(jsonb_build_object(
            'to', d.token,
            'title', push_title,
            'body', push_body,
            'sound', 'default',
            'channelId', 'updates',
            'priority', 'high',
            'data', jsonb_build_object(
                'type', 'staff_notification',
                'event', event_kind,
                'entity_id', new.id
            )
        )),
        timeout_milliseconds := 5000
    )
    from public.bm_update_devices d
    join public.profiles p on p.id = d.user_id
    join public.roles r on r.id = p.role_id
    join auth.users u on u.id = p.id
    where r.id = 2 and r."Name" = 'ADMIN'
      and (u.banned_until is null or u.banned_until <= now())
      and u.deleted_at is null
      and d.token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$';

    return new;
exception
    when others then
        -- A push failure must not roll back registration, ordering or photo upload.
        raise warning 'Bar Manager push enqueue failed for %, row %, SQLSTATE %',
            tg_argv[0], new.id, sqlstate;
        return new;
end;
$function$;

revoke all on function bar_manager_push_private.notify_administrators()
    from public, anon, authenticated;

create trigger bm_push_registration_to_admins
after insert on public.staff_registration_requests
for each row
when (new.status = 'pending')
execute function bar_manager_push_private.notify_administrators('staff_registration');

create trigger bm_push_submitted_order_to_admins
after update of status on public.weekly_orders
for each row
when (
    old.status in ('draft', 'revision_requested')
    and new.status = 'submitted'
    and new.submitted_at is not null
    and new.submitted_at is distinct from old.submitted_at
)
execute function bar_manager_push_private.notify_administrators('order_submitted');

create trigger bm_push_recipe_photo_to_admins
after update of uploaded_at on public.recipe_images
for each row
when (
    old.uploaded_at is null
    and new.uploaded_at is not null
    and new.status = 'pending'
)
execute function bar_manager_push_private.notify_administrators('recipe_photo_submitted');
