import { timingSafeEqual } from 'node:crypto';

const pageSize = 500;
const batchColumns = [
  'id', 'sent_quantity', 'received_quantity',
  'product:inventory_nomenclature!inventory_transfer_items_nomenclature_id_fkey(name,unit)',
  'transfer:inventory_transfers!inventory_transfer_items_transfer_id_fkey!inner(' +
    'id,sent_at,status,' +
    'sender:order_locations!inventory_transfers_from_location_id_fkey(name),' +
    'recipient:order_locations!inventory_transfers_to_location_id_fkey(name))',
].join(',');

type TransferItem = {
  id: string;
  sent_quantity: number;
  received_quantity: number | null;
  product: { name: string; unit: string };
  transfer: {
    id: string;
    sent_at: string;
    status: string;
    sender: { name: string };
    recipient: { name: string };
  };
};

Deno.serve(async (request) => {
  const headers = { 'Cache-Control': 'no-store' };
  const secret = Deno.env.get('TRANSFER_SHEETS_TOKEN');
  const start = Deno.env.get('TRANSFER_SHEETS_START_AT');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, POST' } });
  }
  if (!secret || !start || !url || !serviceKey || !Number.isFinite(Date.parse(start))) {
    return new Response(null, { status: 503, headers });
  }

  const encoder = new TextEncoder();
  const actual = encoder.encode(request.headers.get('Authorization') ?? '');
  const expected = encoder.encode(`Bearer ${secret}`);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return new Response(null, { status: 401, headers });
  }

  if (request.method === 'POST') {
    try {
      const raw = await request.text();
      if (raw.length > 200000) return new Response(null, {status: 413, headers});
      const payload = JSON.parse(raw);
      if (!Array.isArray(payload.rows) || payload.rows.length > 200)
        return new Response(null, {status: 400, headers});
      const results = [];
      for (const row of payload.rows) {
        const response = await fetch(new URL('/rest/v1/rpc/import_sheet_inventory_transfer', url), {
          method: 'POST',
          headers: {apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json'},
          body: JSON.stringify({p_row: row}),
        });
        results.push({key: row.key, ok: response.ok, result: await response.json()});
      }
      return Response.json(results, {headers});
    } catch {
      return new Response(null, {status: 400, headers});
    }
  }

  const query = new URL('/rest/v1/inventory_transfer_items', url);
  query.searchParams.set('select', batchColumns);
  query.searchParams.set('transfer.sent_at', `gte.${new Date(start).toISOString()}`);
  query.searchParams.set('transfer.status', 'neq.draft');
  query.searchParams.set('order', 'id.asc');
  query.searchParams.set('limit', String(pageSize));

  try {
    const rows: TransferItem[] = [];
    while (true) {
      const result = await fetch(query, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      if (!result.ok) throw new Error(`PostgREST returned ${result.status}`);

      const page: TransferItem[] = await result.json();
      rows.push(...page.filter(item => item.transfer.sender.name !== 'Хэппи' && item.transfer.recipient.name !== 'Хэппи'));
      if (page.length < pageSize) break;
      query.searchParams.set('id', `gt.${page[page.length - 1].id}`);
    }

    rows.sort((a, b) => Date.parse(b.transfer.sent_at) - Date.parse(a.transfer.sent_at)
      || a.transfer.id.localeCompare(b.transfer.id) || a.id.localeCompare(b.id));

    return Response.json(rows, { headers });
  } catch (error) {
    console.error('Transfer export failed:', error);
    return new Response(null, { status: 502, headers });
  }
});
