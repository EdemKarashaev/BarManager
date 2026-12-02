import type { SupabaseClient } from '@supabase/supabase-js';
import type { StorageNorm } from './storage-rules';
export async function fetchStorageNorms(client: SupabaseClient, signal: AbortSignal): Promise<StorageNorm[]> {
  const rows: StorageNorm[] = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    if (signal.aborted) throw new Error('Запрос отменён');
    const { data, error } = await client.from('storage_norms')
      .select('id,product_name,category,temperature,shelf_life,storage_conditions,notes')
      .order('id').range(offset, offset + pageSize - 1).abortSignal(signal);
    if (error) throw error;
    const page = (data || []) as StorageNorm[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
export function storageError(error: unknown): string {
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
  if (/permission|denied|jwt|401|403/i.test(message)) return 'Не удалось получить доступ к нормам хранения. Войдите заново или обратитесь к администратору.';
  if (/fetch|network|timeout|abort|отмен/i.test(message)) return 'Не удалось связаться с сервером. Проверьте интернет и повторите попытку.';
  return 'Не удалось загрузить нормы хранения. Повторите попытку. Если ошибка сохраняется, проверьте таблицу storage_norms и права чтения.';
}

export type StorageNormInput = Omit<StorageNorm, 'id'>;

export async function saveStorageNorm(
  client: SupabaseClient,
  input: StorageNormInput,
  id?: number,
): Promise<StorageNorm> {
  const name = input.product_name?.trim();

  if (!name) {
    throw new Error('Укажите наименование позиции.');
  }

  const clean = (value: string | null) =>
    value?.trim() || null;

  const payload = {
    product_name: name,
    category: clean(input.category),
    temperature: clean(input.temperature),
    shelf_life: clean(input.shelf_life),
    storage_conditions: clean(input.storage_conditions),
    notes: clean(input.notes),
    updated_at: new Date().toISOString(),
  };

  const request = id === undefined
    ? client.from('storage_norms').insert(payload)
    : client.from('storage_norms')
        .update(payload)
        .eq('id', id);

  const { data, error } = await request
    .select(
      'id,product_name,category,temperature,shelf_life,storage_conditions,notes'
    )
    .single();

  if (error) throw error;

  return data as StorageNorm;
}


export async function deleteStorageNorm(
  client: SupabaseClient,
  id: number,
): Promise<void> {
  const { data, error } = await client
    .from('storage_norms')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) throw error;

  if (!data) {
    throw new Error(
      'Позиция не найдена или нет права на удаление.',
    );
  }
}
