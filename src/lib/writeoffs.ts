import { supabase } from '@/lib/supabase';

export type WriteoffLocation = { id: string; name: string };
export type WriteoffSettings = {
  default_quantity: number | null;
  threshold: number | null;
  quantity_step: number;
};
export type WriteoffCatalogItem = { code: string; name: string; unit: string } & WriteoffSettings;
export type SharedWriteoffSettings = { threshold_key: string; name: string; unit: string } & WriteoffSettings;

const DEFAULT_WRITE_OFF_SETTINGS: WriteoffSettings = { default_quantity: null, threshold: null, quantity_step: 1 };
type SettingsJoin = { shared: WriteoffSettings | null };
export type WriteoffRule = {
  item_key: string;
  name: string;
  unit: string;
  category: string;
  sort_order: number;
  is_active: boolean;
  is_hidden: boolean;
  show_daily: boolean;
} & WriteoffSettings;
export type WriteoffEntry = {
  name: string;
  unit: string;
  quantity: number;
  comment: string;
  photo: string | null;
  forced_without_photo?: boolean;
};
export type WriteoffExtraDraft = {
  work_date: string;
  item_key: string;
  name: string;
  unit: string;
  quantity: string;
  comment: string;
  photo_path: string;
};

export type WriteoffDay = {
  work_date: string;
  status: 'pending' | 'approved' | 'draft';
  can_return: boolean;
  can_continue: boolean;
  entries: Record<string, WriteoffEntry>;
  revision: number;
};
export type WriteoffAlert = {
  id: number;
  location_id: string;
  work_date: string;
  kind: 'approval' | 'missing';
};

export const WRITE_OFF_PHOTOS = 'bar-writeoff-photos';

const moscowDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function writeoffToday() {
  return moscowDate.format(new Date());
}

export function changeWriteoffDate(isoDate: string, days: number) {
  const date = new Date(isoDate + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function changeWriteoffMonth(month: string, months: number) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 7);
}

export function writeoffMonthDays(month: string) {
  const length = Number(changeWriteoffDate(changeWriteoffMonth(month, 1) + '-01', -1).slice(-2));
  return Array.from({ length }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'));
}

export function writeoffDateLabel(date: string) {
  return date.split('-').reverse().join('.');
}

export function parseWriteoffQuantity(text: string) {
  const value = text.trim().replace(',', '.');
  if (value === '') return null;
  if (!/^\d+(?:\.\d+)?$/.test(value) || Number(value) > 1000000) {
    throw new Error('Введите количество от 0 до 1 000 000.');
  }
  return Number(value);
}

export function adjustWriteoffQuantity(text: string, delta: number) {
  const value = parseWriteoffQuantity(text) ?? 0;
  const quantity = Math.min(1000000, Math.max(0, value + delta));
  return quantity.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 });
}

export function writeoffError(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return 'Не удалось сохранить данные. Попробуйте ещё раз.';
}

const EXTRA_DRAFTS = 'bm_writeoff_extra_drafts';

export async function fetchWriteoffExtraDrafts(location: string, userId: string, first: string, end: string) {
  const { data, error } = await supabase.from(EXTRA_DRAFTS)
    .select('work_date,item_key,name,unit,quantity,comment,photo_path')
    .eq('location_id', location).eq('user_id', userId)
    .gte('work_date', first).lt('work_date', end).order('item_key');
  if (error) throw error;
  return (data ?? []) as WriteoffExtraDraft[];
}

export async function saveWriteoffExtraDraft(location: string, userId: string, draft: WriteoffExtraDraft) {
  const { error } = await supabase.from(EXTRA_DRAFTS).upsert({ location_id: location, user_id: userId, ...draft });
  if (error) throw error;
}

export async function updateWriteoffExtraDraft(
  location: string, userId: string, date: string, key: string, photoPath: string,
  values: Partial<Pick<WriteoffExtraDraft, 'quantity' | 'comment'>>,
) {
  const { error } = await supabase.from(EXTRA_DRAFTS).update(values)
    .eq('location_id', location).eq('user_id', userId).eq('work_date', date)
    .eq('item_key', key).eq('photo_path', photoPath);
  if (error) throw error;
}

export async function removeWriteoffExtraDraft(location: string, userId: string, date: string, key: string) {
  const { error } = await supabase.from(EXTRA_DRAFTS).delete()
    .eq('location_id', location).eq('user_id', userId).eq('work_date', date).eq('item_key', key);
  if (error) throw error;
}

export async function fetchWriteoffLocations() {
  const { data, error } = await supabase.rpc('bm_writeoff_locations');
  if (error) throw error;
  return (data ?? []) as WriteoffLocation[];
}

export async function fetchWriteoffRules(locationId: string) {
  const { data, error } = await supabase.from('bm_writeoff_rules')
    .select('item_key,name,unit,category,sort_order,is_active,is_hidden,show_daily,shared:bm_writeoff_thresholds(default_quantity,threshold,quantity_step)')
    .eq('location_id', locationId).order('sort_order').order('name').order('item_key')
    .overrideTypes<(Omit<WriteoffRule, keyof WriteoffSettings> & SettingsJoin)[], { merge: false }>();
  if (error) throw error;
  return (data ?? [])
    .map(({ shared, ...rule }) => ({ ...rule, ...(shared ?? DEFAULT_WRITE_OFF_SETTINGS) }));
}

export async function fetchWriteoffCatalog(locationId?: string) {
  if (locationId) {
    const { data, error } = await supabase.rpc('bm_writeoff_catalog_at', { p_location: locationId });
    if (error) throw error;
    return (data ?? []) as WriteoffCatalogItem[];
  }
  const { data, error } = await supabase.from('bm_writeoff_catalog')
    .select('code,name,unit,shared:bm_writeoff_thresholds(default_quantity,threshold,quantity_step)').order('name')
    .overrideTypes<(Omit<WriteoffCatalogItem, keyof WriteoffSettings> & SettingsJoin)[], { merge: false }>();
  if (error) throw error;
  return (data ?? [])
    .map(({ shared, ...item }) => ({ ...item, ...(shared ?? DEFAULT_WRITE_OFF_SETTINGS) }));
}

export async function fetchSharedWriteoffSettings() {
  const { data, error } = await supabase.from('bm_writeoff_thresholds')
    .select('threshold_key,name,unit,threshold,default_quantity,quantity_step').order('name');
  if (error) throw error;
  return (data ?? []) as SharedWriteoffSettings[];
}

export async function saveSharedWriteoffSettings(key: string, settings: Partial<WriteoffSettings & { name: string }>) {
  const { data, error } = await supabase.from('bm_writeoff_thresholds')
    .update(settings).eq('threshold_key', key)
    .select('threshold_key,name,unit,threshold,default_quantity,quantity_step').single();
  if (error) throw error;
  return data as SharedWriteoffSettings;
}

export async function deleteSharedWriteoffProduct(key: string) {
  const { error } = await supabase.rpc('bm_writeoff_admin_delete_product', { p_key: key });
  if (error) throw error;
}

async function readWriteoffDays(locationId: string, first: string | null, end: string | null, pending: boolean) {
  const { data, error } = await supabase.rpc('bm_writeoff_read_days', {
    p_location: locationId, p_first: first, p_end: end, p_pending: pending,
  });
  if (error) throw error;
  return (data ?? []) as WriteoffDay[];
}

export function fetchWriteoffDays(locationId: string, first: string, end: string) {
  return readWriteoffDays(locationId, first, end, false);
}

export function fetchPendingWriteoffs(locationId: string) {
  return readWriteoffDays(locationId, null, null, true);
}

export function writeoffStatusLabel(status: WriteoffDay['status']) {
  if (status === 'approved') return 'Подтверждено';
  if (status === 'draft') return 'На доработке';
  return 'На проверке';
}

export async function returnWriteoff(location: string, day: WriteoffDay) {
  const { error } = await supabase.rpc('bm_writeoff_return', {
    p_location: location, p_date: day.work_date, p_revision: day.revision,
  });
  if (error) throw error;
}

export async function setWriteoffRowHidden(location: string, key: string, hidden: boolean) {
  const { error } = await supabase.rpc('bm_writeoff_admin_row_hidden', {
    p_location: location, p_key: key, p_hidden: hidden,
  });
  if (error) throw error;
}

export function catalogRule(item: WriteoffCatalogItem): WriteoffRule {
  return {
    item_key: 'c:' + item.code,
    name: item.name, unit: item.unit, category: '', sort_order: 999,
    is_active: true, is_hidden: false, show_daily: false,
    default_quantity: item.default_quantity, threshold: item.threshold, quantity_step: item.quantity_step,
  };
}

export function isDailyWriteoffRule(rule: WriteoffRule) {
  return rule.is_active && !rule.is_hidden && (rule.show_daily || rule.item_key.startsWith('t:') || rule.default_quantity !== null);
}

export async function addWriteoffRow(location: string, value: { code: string } | { name: string; unit: string }) {
  const { error } = await supabase.rpc('bm_writeoff_admin_add_row', {
    p_location: location,
    p_code: 'code' in value ? value.code : null,
    p_name: 'name' in value ? value.name : null,
    p_unit: 'unit' in value ? value.unit : null,
  });
  if (error) throw error;
}

export async function setWriteoffRowActive(location: string, key: string, active: boolean) {
  const { error } = await supabase.rpc('bm_writeoff_admin_row_active', {
    p_location: location, p_key: key, p_active: active,
  });
  if (error) throw error;
}

export async function reorderWriteoffRows(location: string, expected: string[], order: string[]) {
  const { error } = await supabase.rpc('bm_writeoff_admin_row_order', {
    p_location: location, p_expected: expected, p_order: order,
  });
  if (error) throw error;
}

export function writeoffReportRows(
  rules: WriteoffRule[], days: WriteoffDay[], catalog: WriteoffCatalogItem[],
) {
  const byKey = new Map(catalog.map(item => ['c:' + item.code, item]));
  const used = new Set(days.flatMap(day => Object.keys(day.entries)));
  const rows = new Map(rules.filter(rule => (
    rule.show_daily || rule.item_key.startsWith('t:') || rule.default_quantity !== null || used.has(rule.item_key)
  )).map(rule => [rule.item_key, rule]));
  for (const day of days) {
    for (const [key, entry] of Object.entries(day.entries)) {
      if (!rows.has(key)) {
        rows.set(key, {
          ...catalogRule({
            ...(byKey.get(key) ?? DEFAULT_WRITE_OFF_SETTINGS),
            code: key.slice(2), name: entry.name, unit: entry.unit,
          }),
          item_key: key,
        });
      }
    }
  }
  return [...rows.values()];
}
