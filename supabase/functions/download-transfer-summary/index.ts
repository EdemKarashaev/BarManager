const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers });
  }

  if (req.method !== 'POST') {
    return reply({ error: 'Method not allowed' }, 405);
  }

  const authorization = req.headers.get('Authorization');
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const downloadUrl = Deno.env.get('TRANSFER_DOWNLOAD_URL');
  const token = Deno.env.get('TRANSFER_DOWNLOAD_TOKEN');

  if (!authorization?.startsWith('Bearer ')) {
    return reply({ error: 'Unauthorized' }, 401);
  }

  if (!url || !anonKey || !serviceKey || !downloadUrl || !token) {
    return reply({ error: 'Сервер не настроен' }, 503);
  }

  try {
    const authHeaders = {
      apikey: anonKey,
      Authorization: authorization,
      'Content-Type': 'application/json',
    };

    const user = await fetch(`${url}/auth/v1/user`, {
      headers: authHeaders,
    });

    if (!user.ok) {
      return reply({ error: 'Unauthorized' }, 401);
    }

    const account = await user.json();
    if (typeof account.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(account.id)) {
      return reply({ error: 'Unauthorized' }, 401);
    }

    const permission = await fetch(
      `${url}/rest/v1/rpc/is_inventory_admin`,
      {
        method: 'POST',
        headers: authHeaders,
        body: '{}',
      }
    );

    if (!permission.ok || await permission.json() !== true) {
      return reply({ error: 'Недостаточно прав' }, 403);
    }

    const serviceHeaders = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };
    const raw = await req.text();
    let body;
    try { body = raw.trim() ? JSON.parse(raw) : {}; } catch { body = null; }
    if (!body || typeof body !== 'object') return reply({ error: 'Некорректный запрос' }, 400);
    if (body.action === 'close-period') {
      if (Deno.env.get('TRANSFER_PERIOD_CLOSE_ENABLED') !== 'true') {
        return reply({error:'Обновление периода ещё не включено на сервере. Скачивание доступно.'}, 503);
      }
      if (typeof body.snapshot_id !== 'string' ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.snapshot_id) ||
          ![body.period_start, body.period_end].every(day =>
            typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))) {
        return reply({ error: 'Проверьте даты и скачайте таблицу' }, 400);
      }
      const result = await fetch(`${url}/rest/v1/rpc/request_transfer_period_close`, {
        method: 'POST', headers: serviceHeaders,
        body: JSON.stringify({ p_admin: account.id, p_snapshot_id: body.snapshot_id,
          p_period_start: body.period_start, p_period_end: body.period_end }),
      });
      const value = await result.json();
      if (!result.ok) return reply({ error: value.code === 'P0001'
        ? value.message : 'Не удалось создать запрос на обновление' }, 409);
      if (typeof value !== 'string') throw new Error('Invalid request ID');
      return reply({ok: true, request_id: value});
    }
    if (body.action && body.action !== 'download') return reply({error:'Неизвестное действие'}, 400);
    async function readSnapshot() {
      const result = await fetch(`${url}/rest/v1/rpc/transfer_archive_snapshot`, {
        method: 'POST', headers: serviceHeaders, body: '{}',
      });
      if (!result.ok) throw new Error('Snapshot unavailable');
      const snapshot = await result.json();
      if (!Array.isArray(snapshot)) throw new Error('Invalid snapshot');
      return snapshot;
    }
    const before = await readSnapshot();

    const response = await fetch(downloadUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'download-xlsx',
        token,
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(90000),
    });

    if (!response.ok) {
      throw new Error('Export HTTP error');
    }

    const data = await response.json();

    if (
      data.ok !== true ||
      typeof data.file_base64 !== 'string' ||
      data.file_base64.length > 20000000 ||
      typeof data.filename !== 'string' ||
      !data.filename.endsWith('.xlsx')
    ) {
      throw new Error('Invalid export');
    }

    const bytes = Uint8Array.from(
      atob(data.file_base64),
      c => c.charCodeAt(0)
    );

    if (
      bytes.length !== data.bytes ||
      bytes[0] !== 80 ||
      bytes[1] !== 75
    ) {
      throw new Error('Invalid XLSX');
    }

    const digest = await crypto.subtle.digest(
      'SHA-256', bytes
    );

    const sha256 = Array.from(
      new Uint8Array(digest),
      b => b.toString(16).padStart(2, '0')
    ).join('');

    const after = await readSnapshot();
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      return reply({ error: 'Перемещения изменились при скачивании. Повторите скачивание.' }, 409);
    }
    const sheetRevision = typeof data.sheet_revision === 'string' &&
      /^[0-9a-f]{64}$/.test(data.sheet_revision) ? data.sheet_revision : null;
    const saved = await fetch(`${url}/rest/v1/transfer_download_snapshots?select=id`, {
      method: 'POST',
      headers: { ...serviceHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({
        created_by: account.id,
        filename: data.filename,
        file_base64: data.file_base64,
        file_sha256: sha256,
        source_snapshot: after,
        sheet_revision: sheetRevision,
      }),
    });
    if (!saved.ok) throw new Error('Snapshot storage failed');
    const stored = await saved.json();
    if (!Array.isArray(stored) || typeof stored[0]?.id !== 'string') {
      throw new Error('Snapshot storage failed');
    }
    return reply({
      ok: true,
      snapshot_id: stored[0].id,
      sheet_revision: sheetRevision,
      filename: data.filename,
      file_base64: data.file_base64,
      mime_type:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes: bytes.length,
      sha256,
    });
  } catch {
    return reply({
      error: 'Не удалось скачать таблицу перемещений',
    }, 502);
  }
});

