begin;
create table if not exists public.transfer_download_snapshots (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  filename text not null,
  file_base64 text not null check (length(file_base64) between 4 and 20000000),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  source_snapshot jsonb not null check (jsonb_typeof(source_snapshot) = 'array'),
  sheet_revision text check (sheet_revision is null or sheet_revision ~ '^[0-9a-f]{64}$'),
  consumed_at timestamptz
);
alter table public.transfer_download_snapshots enable row level security;
revoke all on public.transfer_download_snapshots from public, anon, authenticated;
grant select, insert, update, delete on public.transfer_download_snapshots to service_role;
create index if not exists transfer_download_snapshots_expiry_idx on public.transfer_download_snapshots (expires_at);

create or replace function public.transfer_archive_snapshot()
returns jsonb
language sql stable security invoker
set search_path = ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'transfer',to_jsonb(t),
    'items',coalesce((
      select jsonb_agg(to_jsonb(i) order by i.id)
      from public.inventory_transfer_items i where i.transfer_id=t.id
    ),'[]'::jsonb)
  ) order by t.id),'[]'::jsonb)
  from public.inventory_transfers t
  where t.archived_at is null and t.sent_at is not null and t.status <> 'draft';
$function$;
revoke all on function public.transfer_archive_snapshot() from public, anon, authenticated;
grant execute on function public.transfer_archive_snapshot() to service_role;
commit;
