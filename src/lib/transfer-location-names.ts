import { supabase } from './supabase';

export type TransferLocation = { id: string; name: string };

export async function fetchTransferLocationNames(): Promise<TransferLocation[]> {
  const { data, error } = await supabase.rpc('bm_transfer_location_names');
  if (!error) return (data ?? []) as TransferLocation[];
  // Compatibility during a staged database rollout. RLS still applies.
  const fallback = await supabase.from('order_locations').select('id,name');
  if (fallback.error) throw fallback.error;
  return (fallback.data ?? []) as TransferLocation[];
}

export function transferLocationName(locations: TransferLocation[], id: string) {
  return locations.find(location => location.id === id)?.name ?? 'Название ресторана недоступно';
}
