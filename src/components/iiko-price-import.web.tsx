import { useState, type ChangeEvent } from 'react';
import { orderError, ordersRpc, type Catalog } from '@/lib/orders-api';
import {
  previewIikoPrices, readIikoPrices, type PriceImportLast, type PriceImportLink,
} from '@/lib/iiko-price-import';
import { useAppTheme } from '@/providers/theme';
import type { IikoPriceImportProps } from './iiko-price-import';

type ImportState = { links: PriceImportLink[]; last: PriceImportLast[] };
type ImportFile = ReturnType<typeof readIikoPrices>;
const emptyState: ImportState = { links: [], last: [] };
const amount = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });

export function IikoPriceImport({ catalog, setCatalog, disabled }: IikoPriceImportProps) {
  const { colors } = useAppTheme();
  const [file, setFile] = useState<ImportFile | null>(null);
  const [state, setState] = useState(emptyState);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const supplierNames = new Map(catalog.suppliers.filter((s) => s.is_active).map((s) => [s.id, s.name]));
  const products = catalog.products
    .filter((p) => p.is_active && p.supplier_id && supplierNames.has(p.supplier_id))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const byProduct = new Map(products.map((p) => [p.id, p]));
  const saved = new Map(state.links.map((link) => [link.source_key, link]));
  const active = new Map(saved);
  const changes = Object.entries(edits).flatMap(([sourceKey, id]) => {
    const previous = saved.get(sourceKey);
    if ((previous?.product_id ?? '') === id) return [];
    const product = byProduct.get(id);
    if (product?.supplier_id) {
      active.set(sourceKey, { source_key: sourceKey, product_id: id, supplier_id: product.supplier_id });
    } else {
      active.delete(sourceKey);
    }
    return [{
      source_key: sourceKey,
      product_id: product?.id ?? null,
      supplier_id: product?.supplier_id ?? null,
      previous_product_id: previous?.product_id ?? null,
    }];
  });
  const sourceOptions = (file?.prices ?? [])
    .filter((line) => line.label.toLowerCase().includes(query.trim().toLowerCase()));
  const current = sourceOptions.find((line) => line.key === selectedKey) ?? sourceOptions[0];
  const selectedProduct = current ? active.get(current.key)?.product_id ?? '' : '';
  const preview = previewIikoPrices(file?.prices ?? [], [...active.values()], products, state.last);
  const locked = working || disabled;
  const control = {
    background: colors.input, color: colors.text, border: '1px solid ' + colors.border,
    borderRadius: 6, padding: 8, maxWidth: '100%', fontSize: 14,
  };

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!picked) return;
    setWorking(true);
    setError('');
    setMessage('');
    setFile(null);
    setEdits({});
    setQuery('');
    setSelectedKey('');
    try {
      if (picked.size > 10 * 1024 * 1024) throw new Error('Файл должен быть не больше 10 МБ.');
      const parsed = readIikoPrices(await picked.arrayBuffer());
      const live = await ordersRpc<ImportState>('bm_orders_iiko_prices_state');
      setState(live);
      setFile(parsed);
    } catch (issue) {
      setError(orderError(issue));
    } finally {
      setWorking(false);
    }
  }

  async function apply() {
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await ordersRpc<{ updated: number; state: ImportState }>('bm_orders_iiko_prices_apply', {
        p_links: changes,
        p_prices: preview.updates,
      });
      setState(result.state);
      setEdits({});
      setMessage('Сохранено связей: ' + changes.length + '. Обновлено цен: ' + result.updated + '.');
      setCatalog(await ordersRpc<Catalog>('bm_orders_catalog'));
    } catch (issue) {
      setError(orderError(issue));
    } finally {
      setWorking(false);
    }
  }

  return (
    <section aria-label="Импорт цен из iiko" style={{
      background: colors.surface, border: '1px solid ' + colors.border, borderRadius: 10,
      padding: 14, marginBottom: 8, color: colors.text, fontSize: 14,
    }}>
      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Импорт цен из iiko</summary>
        <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
          <label>
            Выгрузка поставок iiko{' '}
            <input type="file" accept=".xls,.xlsx" aria-label="Выбрать выгрузку iiko"
              onChange={(event) => void load(event)} disabled={locked} style={control} />
          </label>
          {error && <div role="alert" style={{ color: colors.error }}>{error}</div>}
          {message && <div role="status" style={{ color: colors.success }}>{message}</div>}
          {file && (
            <>
              <div>
                Строк поставок: {file.scanned}. Без связи: {preview.unlinked}.
                {file.skipped > 0 && ' Пропущено строк без кода или единицы: ' + file.skipped + '.'}
              </div>
              <label>
                Найти позицию iiko{' '}
                <input value={query} onChange={(event) => setQuery(event.target.value)} disabled={locked}
                  placeholder="Товар, поставщик, артикул" style={control} />
              </label>
              <label style={{ display: 'grid', gap: 4 }}>
                Позиция iiko с поставщиком и фасовкой
                <select value={current?.key ?? ''} disabled={locked || !current}
                  onChange={(event) => setSelectedKey(event.target.value)} style={control}>
                  {!current && <option value="">Поиск не нашёл позиции</option>}
                  {sourceOptions.map((line) => (
                    <option key={line.key} value={line.key}>
                      {active.has(line.key) ? 'Связано · ' : ''}{line.label}
                    </option>
                  ))}
                </select>
              </label>
              {current && (
                <label style={{ display: 'grid', gap: 4 }}>
                  Товар Bar Manager с тем же поставщиком и фасовкой
                  <select value={selectedProduct} disabled={locked}
                    onChange={(event) => setEdits({ ...edits, [current.key]: event.target.value })} style={control}>
                    <option value="">Без связи</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} · {supplierNames.get(p.supplier_id ?? '')} · {p.unit}</option>
                    ))}
                  </select>
                </label>
              )}
              {preview.conflicts.length > 0 && (
                <div style={{ color: colors.error }}>
                  Требуют проверки цены: {preview.conflicts.map((id) => byProduct.get(id)?.name).join(', ')}.
                </div>
              )}
              {preview.older > 0 && <div>Пропущено более старых цен: {preview.older}.</div>}
              {preview.unchanged > 0 && <div>Уже проверены по этой дате: {preview.unchanged}.</div>}
              {preview.updates.length > 0 && (
                <div style={{ overflow: 'auto', maxHeight: 240 }}>
                  <table style={{ width: '100%', textAlign: 'left', borderSpacing: 8 }}>
                    <thead><tr><th>Товар</th><th>Было</th><th>Из iiko</th><th>Дата поставки</th></tr></thead>
                    <tbody>
                      {preview.updates.map((price) => (
                        <tr key={price.product_id}>
                          <td>{byProduct.get(price.product_id)?.name}</td>
                          <td>{price.expected_price === null ? '—' : amount.format(Number(price.expected_price))}</td>
                          <td>{amount.format(Number(price.price))}</td>
                          <td>{price.date}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <button type="button" onClick={() => void apply()}
                disabled={locked || (!changes.length && !preview.updates.length)}
                style={{ ...control, justifySelf: 'start', cursor: locked ? 'default' : 'pointer' }}>
                {working ? 'Сохранение…' : preview.updates.length ? 'Применить импорт' : 'Сохранить связи'}
              </button>
            </>
          )}
        </div>
      </details>
    </section>
  );
}
