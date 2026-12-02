import { supabase } from './supabase';

export const barFields = [
  ['group_name', 'Группа'],
  ['name', 'Название'],
  ['ingredients', 'Состав'],
  ['serving', 'Приготовление / подача'],
  ['description', 'Описание'],
  ['comment', 'Комментарий'],
  ['prep_time', 'Время приготовления'],
] as const;

export const barStatusLabels = {
  active: 'В меню',
  coming_soon: 'На ввод',
  phasing_out: 'На вывод',
} as const;

export type BarStatus = keyof typeof barStatusLabels;
export type BarPosition = Record<(typeof barFields)[number][0], string> & {
  id: number;
  kind: 'position' | 'note';
  status: BarStatus;
  is_archived: boolean;
  revision: number;
};

const columns = 'id,kind,group_name,name,ingredients,serving,description,comment,prep_time,status,is_archived,revision';

export async function fetchBarSpecification(signal: AbortSignal): Promise<BarPosition[]> {
  const rows: BarPosition[] = [];
  const pageSize = 200;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await supabase.from('bar_specification').select(columns)
      .order('sort_order').order('id').range(start, start + pageSize - 1).abortSignal(signal);
    if (error) throw error;
    const page = (data ?? []) as BarPosition[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export async function updateBarPosition(
  item: BarPosition,
  changes: Partial<Omit<BarPosition, 'id' | 'kind' | 'revision'>>,
) {
  const { data, error } = await supabase.from('bar_specification')
    .update({ ...changes, revision: item.revision + 1 })
    .eq('id', item.id).eq('revision', item.revision).select(columns).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Позиция уже изменена или недоступна. Обновите список.');
  return data as BarPosition;
}
