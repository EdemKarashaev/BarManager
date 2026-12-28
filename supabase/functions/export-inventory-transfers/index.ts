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
  const receipt = request.method === 'POST';
  const secret = Deno.env.get(receipt ? 'TRANSFER_SHEETS_RECEIPT_TOKEN' : 'TRANSFER_SHEETS_TOKEN');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (request.method !== 'GET' && !receipt) {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, POST' } });
  }
  if (!secret || !url || !serviceKey) {
    return new Response(null, { status: 503, headers });
  }

  const encoder = new TextEncoder();
  const actual = encoder.encode(request.headers.get('Authorization') ?? '');
  const expected = encoder.encode(`Bearer ${secret}`);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return new Response(null, { status: 401, headers });
  }

  const action = new URL(request.url).searchParams.get('action');

  // Worker requests use the existing receipt secret; service-role RPCs
  // are not callable by clients. Legacy unauthenticated queue writes are gone.
  if (action) {
    if (!receipt) return new Response(null, {status: 405, headers});
    try {
      const job = await request.json();
      if (!job || typeof job !== 'object') return new Response(null, {status: 400, headers});
      const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
      if (action !== 'claim-close' && (typeof job.id !== 'string' || !uuid.test(job.id))) {
        return new Response(null, {status: 400, headers});
      }
      let rpc: string;
      let params: Record<string, unknown>;
      switch (action) {
        case 'claim-close':
          rpc = 'claim_transfer_period_close'; params = {}; break;
        case 'prepare-close':
          if (!Array.isArray(job.item_ids) || !job.item_ids.every((id: unknown) =>
            typeof id === 'string' && uuid.test(id)) || !job.plan ||
            typeof job.sheet_revision !== 'string') return new Response(null, {status: 400, headers});
          rpc = 'prepare_transfer_period_close';
          params = {p_id:job.id,p_sheet_revision:job.sheet_revision,p_item_ids:job.item_ids,
            p_plan:job.plan,p_archive_name:job.archive_name}; break;
        case 'complete-close':
          rpc = 'complete_transfer_period_close'; params = {p_id:job.id}; break;
        case 'report-close-error':
          rpc = 'report_transfer_period_close_error';
          params = {p_id:job.id,p_error:String(job.error_message ?? '').slice(0,1000)}; break;
        default: return new Response(null, {status:404,headers});
      }
      const result = await fetch(new URL('/rest/v1/rpc/' + rpc, url), {
        method:'POST', headers:{apikey:serviceKey,Authorization:`Bearer ${serviceKey}`,
          'Content-Type':'application/json'}, body:JSON.stringify(params),
      });
      const value = await result.json();
      if (!result.ok) return Response.json({error:value.code==='P0001'?value.message:'Transfer close RPC failed'},
        {status:409,headers});
      return Response.json(value,{headers});
    } catch (error) {
      console.error('Transfer close worker failed:', error);
      return Response.json({error:'Worker unavailable'},{status:502,headers});
    }
  }

  if (receipt) {
    let items;
    try {
      items = await request.json();
    } catch {
      return new Response(null, { status: 400, headers });
    }
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (!Array.isArray(items) || items.length > 500 || items.some(item =>
      !item || typeof item.item_id !== 'string' || !uuid.test(item.item_id) ||
      !Number.isFinite(item.sent_quantity) || item.sent_quantity <= 0 ||
      !Number.isFinite(item.received_quantity) || item.received_quantity < 0 || item.received_quantity > 99999999999
    )) return new Response(null, { status: 400, headers });

    try {
      const result = await fetch(new URL('/rest/v1/rpc/confirm_sheet_inventory_receipts', url), {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_items: items.map(({ item_id, sent_quantity, received_quantity }) => ({ item_id, sent_quantity, received_quantity })) }),
      });
      if (!result.ok) throw new Error(`PostgREST returned ${result.status}`);
      return Response.json({ confirmed: await result.json() }, { headers });
    } catch (error) {
      console.error('Sheet receipt failed:', error);
      return new Response(null, { status: 502, headers });
    }
  }

  const query = new URL('/rest/v1/inventory_transfer_items', url);
  query.searchParams.set('select', batchColumns);
  query.searchParams.set('transfer.sent_at', 'not.is.null');
  query.searchParams.set('transfer.status', 'neq.draft');
  query.searchParams.set('transfer.archived_at', 'is.null');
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
      rows.push(...page);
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
