create table public.bm_web_push_subscriptions (
    endpoint text primary key check (length(endpoint) between 1 and 2048),
    user_id uuid not null references auth.users(id) on delete cascade,
    p256dh text not null,
    auth_key text not null,
    last_test_at timestamptz
);

create index bm_web_push_subscriptions_user_idx
    on public.bm_web_push_subscriptions (user_id);

alter table public.bm_web_push_subscriptions enable row level security;
revoke all on public.bm_web_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.bm_web_push_subscriptions to service_role;

-- All instances share the same VAPID key pair, initialized on the first request.
create function public.bm_web_push_vapid(p_candidate jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    keys jsonb;
begin
    select decrypted_secret::jsonb into keys
    from vault.decrypted_secrets where name = 'bar_manager_web_push_vapid';

    if keys is null and p_candidate is not null then
        perform pg_advisory_xact_lock(hashtext('bar_manager_web_push_vapid'));
        select decrypted_secret::jsonb into keys
        from vault.decrypted_secrets where name = 'bar_manager_web_push_vapid';
        if keys is null then
            perform vault.create_secret(p_candidate::text, 'bar_manager_web_push_vapid');
            keys := p_candidate;
        end if;
    end if;

    return keys;
end;
$$;

revoke all on function public.bm_web_push_vapid(jsonb) from public, anon, authenticated;
grant execute on function public.bm_web_push_vapid(jsonb) to service_role;

select vault.create_secret(
    gen_random_uuid()::text || gen_random_uuid()::text,
    'bar_manager_web_push_dispatch'
);

create function public.bm_web_push_check_dispatch(p_token text)
returns boolean language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from vault.decrypted_secrets
        where name = 'bar_manager_web_push_dispatch'
          and decrypted_secret = p_token
    );
$$;

revoke all on function public.bm_web_push_check_dispatch(text) from public, anon, authenticated;
grant execute on function public.bm_web_push_check_dispatch(text) to service_role;

create schema if not exists bar_manager_web_push_private;
revoke all on schema bar_manager_web_push_private from public, anon, authenticated;

create function bar_manager_web_push_private.enqueue()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    forced boolean := false;
    event_kind text;
    token text;
begin
    if not exists (select 1 from public.bm_web_push_subscriptions d where d.user_id = new.user_id) then
        return new;
    end if;

    if tg_table_name = 'bm_staff_announcements' then
        event_kind := 'announcement';
        select coalesce(b.force_sound, false) into forced
        from bar_manager_push_private.staff_announcement_batches b
        where b.id = new.batch_id;
    else
        event_kind := case new.kind when 'approval' then 'writeoff_approval' else 'writeoff_reminder' end;
    end if;

    select decrypted_secret into strict token
    from vault.decrypted_secrets where name = 'bar_manager_web_push_dispatch';

    perform net.http_post(
        url := 'https://cdiunbffdbyzmmthehic.supabase.co/functions/v1/web-push',
        headers := jsonb_build_object('Content-Type', 'application/json', 'X-BM-Dispatch', token),
        body := jsonb_build_object('action', 'dispatch', 'userId', new.user_id,
            'event', event_kind, 'forceSound', coalesce(forced, false)),
        timeout_milliseconds := 20000
    );

    return new;
exception when others then
    raise warning 'Browser notification enqueue failed (SQLSTATE %)', sqlstate;
    return new;
end;
$$;
revoke all on function bar_manager_web_push_private.enqueue() from public, anon, authenticated;

create trigger push_staff_announcement_to_browser
after insert on public.bm_staff_announcements
for each row execute function bar_manager_web_push_private.enqueue();

create trigger push_writeoff_alert_to_browser
after insert on public.bm_writeoff_alerts
for each row execute function bar_manager_web_push_private.enqueue();
