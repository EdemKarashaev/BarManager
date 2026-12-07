import { decimalUnits } from '@/lib/order-rules';
import { supabase } from '@/lib/supabase';

export type WriteoffLocation = { id: string; name: string };
export type WriteoffSettings = {
  quantity_step: number;
  default_quantity: number | null;
  threshold: number | null;
};
export type WriteoffSharedRow = WriteoffSettings & { threshold_key: string; name: string; unit: string };
export type WriteoffCatalogItem = {
  code: string;
  name: string;
  unit: string;
  threshold_key?: string;
  settings?: WriteoffSettings | null;
};
export type WriteoffRule = WriteoffSettings & {
  item_key: string;
  name: string;
  unit: string;
  category: string;
  sort_order: number;
  threshold_key: string | null;
};
export type WriteoffEntry = {
  name: string;
  unit: string;
  quantity: number;
  comment: string;
  photo: string | null;
};
export type WriteoffDay = {
  work_date: string;
  status: 'pending' | 'approved';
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

const MAX_WRITEOFF_QUANTITY = 1000000;
const WRITEOFF_STEP_DECIMALS = 6;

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
  if (!/^\d+(?:\.\d+)?$/.test(value) || Number(value) > MAX_WRITEOFF_QUANTITY) {
    throw new Error('Введите количество от 0 до 1 000 000.');
  }
  return Number(value);
}

export function parseWriteoffStep(text: string) {
  const value = parseWriteoffQuantity(text);
  const decimal = text.trim().replace(',', '.').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  if (!value || decimalUnits(decimal, WRITEOFF_STEP_DECIMALS) === null) {
    throw new Error('Укажите положительный шаг с точностью до 6 знаков после запятой.');
  }
  return value;
}

export function changeWriteoffQuantity(text: string, step: number, direction: -1 | 1) {
  const raw = text.trim().replace(',', '.') || '0';
  if (!/^\d+(?:\.\d+)?$/.test(raw) || Number(raw) > MAX_WRITEOFF_QUANTITY) return null;
  const stepText = step.toString();
  const decimals = Math.max(raw.split('.')[1]?.length ?? 0, stepText.split('.')[1]?.length ?? 0);
  const current = decimalUnits(raw, decimals);
  const increment = decimalUnits(stepText, decimals);
  if (current === null || increment === null || increment <= 0n) return null;
  const next = current + BigInt(direction) * increment;
  if (next <= 0n) return current > 0n ? '0' : null;

  const scale = 10n ** BigInt(decimals);
  if (next > BigInt(MAX_WRITEOFF_QUANTITY) * scale) return null;
  const whole = (next / scale).toString();
  const fraction = (next % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? whole + '.' + fraction : whole;
}

export function writeoffError(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return 'Не удалось сохранить данные. Попробуйте ещё раз.';
}

export async function fetchWriteoffLocations() {
  const { data, error } = await supabase.rpc('bm_writeoff_locations');
  if (error) throw error;
  return (data ?? []) as WriteoffLocation[];
}

export async function fetchWriteoffRules(locationId: string) {
  const { data, error } = await supabase.from('bm_writeoff_rules')
    .select('item_key,name,unit,category,sort_order,default_quantity,threshold,quantity_step,threshold_key')
    .eq('location_id', locationId).order('sort_order').order('name');
  if (error) throw error;
  return (data ?? []) as WriteoffRule[];
}

export async function fetchSharedWriteoffRows() {
  const { data, error } = await supabase.rpc('bm_writeoff_shared_rows');
  if (error) throw error;
  return (data ?? []) as WriteoffSharedRow[];
}

const DAY_FIELDS = 'work_date,status,entries,revision';

export async function fetchWriteoffDays(locationId: string, first: string, end: string) {
  const { data, error } = await supabase.from('bm_writeoff_days').select(DAY_FIELDS)
    .eq('location_id', locationId).gte('work_date', first).lt('work_date', end).order('work_date');
  if (error) throw error;
  return (data ?? []) as WriteoffDay[];
}

export async function fetchPendingWriteoffs(locationId: string) {
  const { data, error } = await supabase.from('bm_writeoff_days').select(DAY_FIELDS)
    .eq('location_id', locationId).eq('status', 'pending').order('work_date', { ascending: false });
  if (error) throw error;
  return (data ?? []) as WriteoffDay[];
}

export function catalogRule(item: WriteoffCatalogItem): WriteoffRule {
  return {
    item_key: 'c:' + item.code,
    name: item.name, unit: item.unit, category: '', sort_order: 999,
    threshold_key: item.threshold_key ?? null,
    default_quantity: item.settings?.default_quantity ?? null,
    threshold: item.settings?.threshold ?? null,
    quantity_step: item.settings?.quantity_step ?? 1,
  };
}

export function isDailyWriteoffRule(rule: WriteoffRule) {
  return rule.item_key.startsWith('t:') || rule.default_quantity !== null;
}

export function writeoffReportRows(rules: WriteoffRule[], days: WriteoffDay[]) {
  const rows = new Map(rules.map(rule => [rule.item_key, rule]));
  for (const day of days) {
    for (const [key, entry] of Object.entries(day.entries)) {
      if (!rows.has(key)) {
        rows.set(key, {
          ...catalogRule({ code: key.slice(2), name: entry.name, unit: entry.unit }),
          item_key: key,
        });
      }
    }
  }
  return [...rows.values()];
}
