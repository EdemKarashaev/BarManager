import { useState, type ChangeEvent } from 'react';
import { orderError, ordersRpc, type Catalog } from '@/lib/orders-api';
import {
  iikoEligibleSource, previewIikoPrices, readIikoPrices, suggestIikoLinks,
  type IikoSupplierAlias, type PriceImportLast, type PriceImportLink,
} from '@/lib/iiko-price-import';
import { normalizeSearch } from '@/lib/recipe-model';
import { useAppTheme } from '@/providers/theme';
import type { IikoPriceImportProps, IikoPriceSuggestion } from './iiko-price-import';

type ImportState = { links: PriceImportLink[]; last: PriceImportLast[]; suppliers: IikoSupplierAlias[] };
type ImportFile = ReturnType<typeof readIikoPrices>;
const emptyState: ImportState = { links: [], last: [], suppliers: [] };
const amount = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });

export function IikoPriceImport({ catalog, setCatalog, disabled, children }: IikoPriceImportProps) {
  const { colors } = useAppTheme();
  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileName, setFileName] = useState('');
  const [state, setState] = useState(emptyState);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [productQuery, setProductQuery] = useState('');
  const [productId, setProductId] = useState('');
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceKey, setSourceKey] = useState('');
  const [confirmed, setConfirmed] = useState(false);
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
  const changes = Object.entries(edits).flatMap(([key, id]) => {
    const previous = saved.get(key);
    if ((previous?.product_id ?? '') === id) return [];
    const product = byProduct.get(id);
    if (product?.supplier_id) {
      active.set(key, { source_key: key, product_id: id, supplier_id: product.supplier_id });
    } else {
      active.delete(key);
    }
    return [{
      source_key: key, product_id: product?.id ?? null,
      supplier_id: product?.supplier_id ?? null, previous_product_id: previous?.product_id ?? null,
      confirmed: true,
    }];
  });

  const target = byProduct.get(productId);
  const targetSupplier = target?.supplier_id ? supplierNames.get(target.supplier_id) : '';
  const supplierLinked = state.suppliers.some((alias) => alias.supplier_id === target?.supplier_id);
  const lines = file?.prices ?? [];
  const bySource = new Map(lines.map((line) => [line.key, line]));
  const matches = (label: string, search: string) => normalizeSearch(search).split(' ')
    .filter(Boolean).every((word) => normalizeSearch(label).includes(word));
  const targetOptions = products.filter((p) => p.id === productId ||
    matches(p.name + ' ' + (supplierNames.get(p.supplier_id ?? '') || ''), productQuery));
  const sourceOptions = target ? lines.filter((line) =>
    iikoEligibleSource(line, target.supplier_id, state.suppliers) && matches(line.label, sourceQuery)) : [];
  const current = sourceOptions.find((line) => line.key === sourceKey);
  const linkedId = current ? active.get(current.key)?.product_id : undefined;
  const sourceConflict = !!current && (current.invalid || current.prices.length !== 1 || !current.prices[0]);
  const inferred = suggestIikoLinks(lines, products, state.suppliers, new Set([...saved.keys(), ...Object.keys(edits)]));
  const preview = previewIikoPrices(lines, [...active.values(), ...inferred], products, state.last, state.suppliers);
  const suggestions = new Map(preview.updates
    .filter((entry) => !byProduct.get(entry.product_id)?.price_check && !dismissed.has(entry.product_id))
    .map((entry) => [entry.product_id, entry]));
  const bulkUpdates = preview.updates.filter((entry) => byProduct.get(entry.product_id)?.price_check);
  const locked = working || disabled;
  const control = {
    background: colors.input, color: colors.text, border: '1px solid ' + colors.border,
    borderRadius: 8, padding: 8, maxWidth: '100%', fontSize: 14, minWidth: 0,
  };
  const grid = { display: 'grid', gap: 5, minWidth: 0 };

  function chooseProduct(id: string) {
    setProductId(id);
    setSourceQuery('');
    setSourceKey('');
    setConfirmed(false);
  }

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!picked) return;
    setWorking(true);
    setError('');
    setMessage('');
    setFile(null);
    setFileName('');
    setEdits({});
    setDismissed(new Set());
    setProductQuery('');
    chooseProduct('');
    try {
      if (picked.size > 10 * 1024 * 1024) throw new Error('Файл должен быть не больше 10 МБ.');
      const parsed = readIikoPrices(await picked.arrayBuffer());
      const live = await ordersRpc<ImportState>('bm_orders_iiko_prices_state');
      setState(live);
      setFile(parsed);
      setFileName(picked.name);
    } catch (issue) {
      setError(orderError(issue));
    } finally {
      setWorking(false);
    }
  }

  async function apply(linksOnly: boolean, suggestion?: IikoPriceSuggestion) {
    if (locked) return;
    const links = suggestion ? [
      ...changes.filter((link) => suggestion.source_keys.includes(link.source_key)),
      ...inferred.filter((link) => suggestion.source_keys.includes(link.source_key))
        .map((link) => ({ ...link, previous_product_id: null, confirmed: true })),
    ] : changes;
    const prices = suggestion ? [suggestion] : linksOnly ? [] : bulkUpdates;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await ordersRpc<{ updated: number; checked: number; state: ImportState }>('bm_orders_iiko_prices_apply', {
        p_links: links,
        p_prices: prices,
      });
      setState(result.state);
      const savedKeys = new Set(links.map((link) => link.source_key));
      setEdits((drafts) => Object.fromEntries(
        Object.entries(drafts).filter(([key]) => !savedKeys.has(key)),
      ));
      setConfirmed(false);
      setMessage(linksOnly ? 'Связи сохранены. Цены ждут подтверждения.'
        : 'Сверено цен: ' + result.checked + '. Изменено цен: ' + result.updated + '.');
      if (!linksOnly) setCatalog(await ordersRpc<Catalog>('bm_orders_catalog'));
    } catch (issue) {
      setError(orderError(issue));
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
    <section aria-label="Импорт цен из iiko" style={{
      background: colors.surface, border: '1px solid ' + colors.border, borderRadius: 10,
      padding: 14, marginBottom: 8, color: colors.text, fontSize: 14, fontFamily: 'system-ui, sans-serif',
    }}>
      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Импорт цен из iiko</summary>
        <div style={{ ...grid, gap: 12, marginTop: 12 }}>
          <label style={grid}>
            Выгрузка поставок iiko
            <input type="file" accept=".xls,.xlsx" aria-label="Выбрать выгрузку iiko"
              onChange={(event) => void load(event)} disabled={locked} style={control} />
          </label>
          {!!working && <div role="status">Обрабатываем запрос…</div>}
          {error && <div role="alert" style={{ color: colors.error }}>{error}</div>}
          {message && <div role="status" style={{ color: colors.success }}>{message}</div>}
          {file && <>
            <div style={{ color: colors.muted, overflowWrap: 'anywhere' }}>
              {fileName} · строк: {file.scanned} · вариантов без привязки: {preview.unlinked}
              {file.skipped > 0 && ' · неполных строк: ' + file.skipped}
            </div>
            <label style={grid}>
              Найти товар в каталоге заказов
              <input value={productQuery} onChange={(event) => setProductQuery(event.target.value)} disabled={locked}
                placeholder="Название товара или поставщика" style={control} />
            </label>
            <label style={grid}>
              Товар Bar Manager
              <select value={productId} disabled={locked} style={control}
                onChange={(event) => chooseProduct(event.target.value)}>
                <option value="">Выберите товар</option>
                {targetOptions.map((p) => <option key={p.id} value={p.id}>
                  {p.name} · {supplierNames.get(p.supplier_id ?? '')}
                </option>)}
              </select>
            </label>
            {target && <div style={{ ...grid, gap: 8 }}>
              <div><strong>{target.name}</strong> · {targetSupplier} · {target.unit}</div>
              {!supplierLinked ? <div>Для этого поставщика ещё не подтверждён ИНН из iiko.</div> : <>
                <label style={grid}>
                  Поиск в накладных поставщика {targetSupplier}
                  <input value={sourceQuery} onChange={(event) => {
                    setSourceQuery(event.target.value); setSourceKey(''); setConfirmed(false);
                  }} disabled={locked} placeholder="Название, артикул или фасовка" style={control} />
                </label>
                <label style={grid}>
                  Позиция из iiko
                  <select value={sourceKey} disabled={locked || !sourceOptions.length} style={control}
                    onChange={(event) => { setSourceKey(event.target.value); setConfirmed(false); }}>
                    <option value="">{sourceOptions.length ? 'Выберите строку из iiko' : 'Подходящих строк в файле нет'}</option>
                    {sourceOptions.map((line) => <option key={line.key} value={line.key}>
                      {line.item} · {line.article} · {line.unit}
                      {active.get(line.key)?.product_id === productId ? ' · привязано' : ''}
                    </option>)}
                  </select>
                </label>
              </>}
              {current && <div style={{
                ...grid, padding: 10, border: '1px solid ' + colors.border, borderRadius: 8, overflowWrap: 'anywhere',
              }}>
                <strong>{current.item}</strong>
                <div>{current.article} · {current.unit}</div>
                <div>{current.supplier}</div>
                <div>Цена поставщика: {sourceConflict ? 'требует проверки' : amount.format(Number(current.prices[0]))}
                  {current.date && ' · дата ' + current.date}</div>
                {current.invoices.length > 0 && <div>
                  Накладные: {current.invoices.slice(0, 3).join('; ')}
                  {current.invoices.length > 3 && ' и ещё ' + (current.invoices.length - 3)}
                </div>}
                {linkedId && linkedId !== productId && <div role="status">
                  Эта строка уже привязана к товару «{byProduct.get(linkedId)?.name ?? 'Другой товар'}».
                </div>}
                {linkedId === productId && <button type="button" disabled={locked} style={{ ...control, justifySelf: 'start' }}
                  onClick={() => setEdits({ ...edits, [current.key]: '' })}>Снять привязку</button>}
                {!linkedId && !sourceConflict && <>
                  <label>
                    <input type="checkbox" checked={confirmed} disabled={locked}
                      onChange={(event) => setConfirmed(event.target.checked)} /> Товар и фасовка совпадают
                  </label>
                  <button type="button" disabled={locked || !confirmed} style={{ ...control, justifySelf: 'start' }}
                    onClick={() => {
                      setEdits({ ...edits, [current.key]: productId });
                      setConfirmed(false);
                    }}>Привязать строку</button>
                </>}
              </div>}
            </div>}
            {preview.conflicts.length > 0 && <div style={{ color: colors.error }}>
              Требуют проверки цены: {preview.conflicts.map((id) => byProduct.get(id)?.name).join(', ')}.
            </div>}
            {preview.older > 0 && <div>Пропущено более старых цен: {preview.older}.</div>}
            {suggestions.size > 0 && <div>Предложения в таблице товаров: {suggestions.size}.</div>}
            {bulkUpdates.length > 0 && <div style={{ overflow: 'auto', maxHeight: 250 }}>
              <table style={{ width: '100%', textAlign: 'left', borderSpacing: 8 }}>
                <thead><tr><th>Товар Bar Manager</th><th>Было</th><th>Из iiko</th><th>Поставка</th></tr></thead>
                <tbody>{bulkUpdates.map((price) => <tr key={price.product_id}>
                  <td>{byProduct.get(price.product_id)?.name}</td>
                  <td>{price.expected_price === null ? '—' : amount.format(Number(price.expected_price))}</td>
                  <td>{amount.format(Number(price.price))}</td>
                  <td>{price.date}{price.source_keys.map(key => {
                    const line = bySource.get(key);
                    return line && <div key={key} style={{ color: colors.muted }}>
                      {line.article} · {line.unit}{line.invoices[0] && ' · ' + line.invoices[0]}
                    </div>;
                  })}</td>
                </tr>)}</tbody>
              </table>
            </div>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" onClick={() => void apply(true)} disabled={locked || !changes.length}
                style={control}>Сохранить привязки{changes.length ? ' (' + changes.length + ')' : ''}</button>
              <button type="button" onClick={() => void apply(false)} disabled={locked || !bulkUpdates.length}
                style={{ ...control, borderColor: colors.primary }}>Обновить ранее сверенные цены{bulkUpdates.length ? ' (' + bulkUpdates.length + ')' : ''}</button>
            </div>
          </>}
        </div>
      </details>
    </section>
    {children({
      suggestions,
      busy: locked,
      accept: (price) => void apply(false, price),
      dismiss: (id) => setDismissed((current) => new Set(current).add(id)),
    })}
    </>
  );
}
