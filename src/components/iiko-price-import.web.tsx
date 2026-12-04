import { findIikoCandidates } from '@/lib/iiko-price-matching';
import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { orderError, ordersRpc, type Catalog } from '@/lib/orders-api';
import {
  iikoEligibleSource, previewIikoPrices, readIikoPrices,
  type IikoSupplierAlias, type PriceImportLast, type PriceImportLink,
} from '@/lib/iiko-price-import';
import { normalizeSearch } from '@/lib/recipe-model';
import { useAppTheme } from '@/providers/theme';
import type { IikoPriceImportProps } from './iiko-price-import';

type ImportState = { links: PriceImportLink[]; last: PriceImportLast[]; suppliers: IikoSupplierAlias[] };
type ImportFile = ReturnType<typeof readIikoPrices>;
type PriceUpdate = ReturnType<typeof previewIikoPrices>['updates'][number];

const priceKey = (price: PriceUpdate) => JSON.stringify([
  price.product_id, price.supplier_id, price.expected_price, price.price,
  price.date, [...price.source_keys].sort(),
]);
const emptyState: ImportState = { links: [], last: [], suppliers: [] };
const amount = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });

export function IikoPriceImport({
  catalog, setCatalog, disabled, onFileLoaded, renderCatalog,
}: IikoPriceImportProps) {
  const { colors } = useAppTheme();
  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileName, setFileName] = useState('');
  const [state, setState] = useState(emptyState);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [productQuery, setProductQuery] = useState('');
  const [productId, setProductId] = useState('');
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceKey, setSourceKey] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [autoLinks, setAutoLinks] = useState<PriceImportLink[]>([]);
  const [decisions, setDecisions] = useState<Record<string, 'accepted' | 'rejected'>>({});
  const [savedPrices, setSavedPrices] = useState<PriceUpdate[]>([]);
  const [compared, setCompared] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;

    ordersRpc<ImportState>('bm_orders_iiko_prices_state')
      .then(live => {
        if (!cancelled) setState(live);
      })
      .catch(issue => {
        if (!cancelled) setError(orderError(issue));
      });

    return () => {
      cancelled = true;
    };
  }, []);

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
  const proposedLinks = autoLinks.filter((link) =>
    !active.has(link.source_key) && !Object.hasOwn(edits, link.source_key));
  const preview = previewIikoPrices(
    lines, [...active.values(), ...proposedLinks], products, state.last, state.suppliers,
  );
  const approved = preview.updates.filter((price) => decisions[priceKey(price)] === 'accepted');
  const approvedKeys = new Set(approved.flatMap((price) => price.source_keys));
  const proposals = new Map(preview.updates.map((price) => [price.product_id, price]));
  const savedByProduct = new Map(savedPrices.map((price) => [price.product_id, price]));
  const locked = working || disabled;
  const control = {
    background: colors.input, color: colors.text, border: '1px solid ' + colors.border,
    borderRadius: 8, padding: 8, maxWidth: '100%', fontSize: 14, minWidth: 0,
  };
  const grid = { display: 'grid', gap: 5, minWidth: 0 };

  function buildAutoLinks(
    sourceLines: ImportFile['prices'],
    importState: ImportState,
    existingLinks: PriceImportLink[],
  ) {
    const usedSources = new Set(
      existingLinks.map(link => link.source_key)
    );

    const availableKeys = new Set(
      sourceLines.map(line => line.key)
    );

    const linkedProducts = new Set(
      existingLinks
        .filter(link => availableKeys.has(link.source_key))
        .map(link => link.product_id)
    );

    const candidates = products.flatMap(product => {
      if (!product.supplier_id ||
          linkedProducts.has(product.id)) return [];

      return findIikoCandidates(
        product,
        sourceLines.filter(line => !usedSources.has(line.key)),
        importState.suppliers,
      )
      .filter(candidate => candidate.unitMatches)
      .map(candidate => ({
        ...candidate,
        product,
      }));
    });

    candidates.sort((a,b) =>
      b.score - a.score ||
      b.line.date.localeCompare(a.line.date)
    );

    const result: PriceImportLink[] = [];

    for (const candidate of candidates) {
      const { product, line } = candidate;

      if (!product.supplier_id ||
          linkedProducts.has(product.id) ||
          usedSources.has(line.key)) continue;

      result.push({
        source_key: line.key,
        product_id: product.id,
        supplier_id: product.supplier_id,
      });

      linkedProducts.add(product.id);
      usedSources.add(line.key);
    }

    return result;
  }

  function comparePrices() {
    setAutoLinks(buildAutoLinks(
      lines.filter(line => !Object.hasOwn(edits,line.key)),
      state,
      [...active.values()],
    ));
    setCompared(true);
  }

  const fallbackCandidates = useMemo(() => {
    const result = new Map<
      string,
      ReturnType<typeof findIikoCandidates>[number]
    >();

    if (!file || !compared) return result;

    for (const product of products) {
      const candidate = findIikoCandidates(
        product,
        file.prices.filter(line =>
          !iikoEligibleSource(
            line,
            product.supplier_id,
            state.suppliers
          )
        ),
        state.suppliers,
        true,
      ).find(item =>
        item.unitMatches &&
        !item.supplierMatches
      );

      if (candidate) {
        result.set(product.id, candidate);
      }
    }

    return result;
  }, [file, compared, catalog, state.suppliers]);

  function renderSource(id: string) {
    const foundProposal = proposals.get(id);
    const proposal = foundProposal &&
      decisions[priceKey(foundProposal)] !== 'rejected'
      ? foundProposal : undefined;
    const savedPrice = savedByProduct.get(id);
    const product = byProduct.get(id);

    const savedMatches = savedPrice &&
      product?.supplier_id === savedPrice.supplier_id &&
      product.unit_price !== null &&
      Number(product.unit_price) === Number(savedPrice.price);

    const price = proposal ??
      (savedMatches ? savedPrice : undefined);

    if (!price) {
      const previous = state.last.find(
        entry => entry.product_id === id
      );

      const links = state.links.filter(
        link => link.product_id === id &&
          link.supplier_id === product?.supplier_id
      );

      if (preview.conflicts.includes(id)) {
        return <span style={{
          color: colors.error,
          fontSize: 12,
        }}>Требует проверки</span>;
      }

      if (links.length > 0) {
        return <div style={{
          display: 'grid',
          gap: 3,
          fontSize: 12,
        }}>
          {previous && <strong style={{
            color: colors.text,
            fontSize: 14,
          }}>
            {amount.format(Number(previous.price))}
          </strong>}

          <span style={{ color: colors.success }}>
            ✓ Сопоставлено
          </span>

          {previous && <span style={{
            color: colors.muted,
          }}>
            iiko · {previous.date}
          </span>}
        </div>;
      }

      const candidate = fallbackCandidates.get(id);

      if (candidate) {
        const line = candidate.line;

        return <div style={{
          display: 'grid',
          gap: 3,
          fontSize: 12,
        }}>
          <strong style={{
            fontSize: 14,
            color: '#B58A36',
          }}>
            {amount.format(Number(line.prices[0]))}
          </strong>

          <span>{line.item}</span>

          <span style={{ color: '#B58A36' }}>
            Проверьте поставщика
          </span>

          <details>
            <summary style={{
              cursor: 'pointer',
              color: colors.muted,
            }}>Подробнее</summary>
            <div>{line.supplier}</div>
            <div>{line.article}</div>
            <div>{line.unit}</div>
            <div>{line.date}</div>
          </details>
        </div>;
      }

      return <span style={{
        color: colors.muted,
        fontSize: 12,
      }}>—</span>;
    }

    const key = priceKey(price);
    const decision = decisions[key];
    const difference = Number(price.price) -
      Number(price.expected_price);

    const sources = price.source_keys
      .map(key => bySource.get(key))
      .filter(Boolean);

    const automatic = proposedLinks.some(
      link => link.product_id === id
    );

    return <div style={{
      ...grid,
      fontFamily: 'system-ui, sans-serif',
      fontSize: 12,
      color: colors.text,
      overflowWrap: 'anywhere',
      padding: '4px 0',
    }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
      }}>
        <strong style={{
          fontSize: 14,
          color: difference > 0
            ? colors.error
            : difference < 0
              ? colors.success
              : colors.text,
        }}>
          {amount.format(Number(price.price))}
        </strong>

        {proposal && <>
          <button type="button"
            title="Принять цену и соответствие"
            aria-label="Принять цену и соответствие"
            disabled={locked || decision === 'accepted'}
            style={{
              ...control,
              padding: '3px 8px',
              color: colors.success,
            }}
            onClick={() => setDecisions(prev => ({
              ...prev, [key]: 'accepted',
            }))}>
            ✓
          </button>

          <button type="button"
            title="Отклонить цену"
            aria-label="Отклонить цену"
            disabled={locked || decision === 'rejected'}
            style={{
              ...control,
              padding: '3px 8px',
              color: colors.error,
            }}
            onClick={() => setDecisions(prev => ({
              ...prev, [key]: 'rejected',
            }))}>
            ×
          </button>
        </>}
      </div>

      {proposal && price.expected_price !== null &&
        difference !== 0 && <div style={{
          color: difference > 0
            ? colors.error : colors.success,
        }}>
          {difference > 0 ? '+' : ''}
          {amount.format(difference)}
        </div>}

      {automatic && <div style={{ color: '#B58A36' }}>
        {sources[0]?.item.replace(
          /\s*\([^()]*\)\s*$/, ''
        ) ?? 'Автоподбор'}
      </div>}

      {decision && <div style={{ color: colors.muted }}>
        {decision === 'accepted'
          ? 'К сохранению'
          : 'Отклонено'}
      </div>}

      {!proposal && <div style={{ color: colors.success }}>
        Цена сохранена
      </div>}

      <details>
        <summary style={{
          cursor: 'pointer',
          color: colors.muted,
        }}>Источник цены</summary>

        {sources.map(source => source && <div
          key={source.key}
          style={{ marginTop: 6 }}>
          <strong>{source.item}</strong>
          <div>{source.article}</div>
          <div>{source.supplier}</div>
          <div>Ед. изм.: {source.unit}</div>
          <div>Дата: {source.date}</div>
          <div>{source.invoices.join(', ')}</div>
        </div>)}
      </details>
    </div>;
  }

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
    setAutoLinks([]);
    setDecisions({});
    setSavedPrices([]);
    setCompared(false);
    setEdits({});
    setProductQuery('');
    chooseProduct('');
    try {
      if (picked.size > 10 * 1024 * 1024) throw new Error('Файл должен быть не больше 10 МБ.');
      const parsed = readIikoPrices(await picked.arrayBuffer());
      const live = await ordersRpc<ImportState>('bm_orders_iiko_prices_state');
      setState(live);
      setAutoLinks(buildAutoLinks(
        parsed.prices,
        live,
        live.links,
      ));
      setCompared(true);
      setFile(parsed);
      setFileName(picked.name);
      onFileLoaded();
    } catch (issue) {
      setError(orderError(issue));
    } finally {
      setWorking(false);
    }
  }

  async function apply(linksOnly: boolean) {
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await ordersRpc<{ updated: number; state: ImportState }>('bm_orders_iiko_prices_apply', {
        p_links: linksOnly ? changes : [...changes, ...proposedLinks
          .filter((link) => approvedKeys.has(link.source_key))
          .map((link) => ({ ...link, previous_product_id: null, confirmed: true }))],
        p_prices: linksOnly ? [] : approved,
      });
      setState(result.state);
      setEdits({});
      setConfirmed(false);
      setMessage(linksOnly ? 'Связи сохранены. Цены ждут подтверждения.'
        : 'Обновлено цен в каталоге: ' + result.updated + '.');
      if (!linksOnly) {
        setSavedPrices((previous) => [
          ...previous.filter((price) => !approved.some((update) => update.product_id === price.product_id)),
          ...approved,
        ]);
        setDecisions({});
        setCatalog(await ordersRpc<Catalog>('bm_orders_catalog'));
      }
    } catch (issue) {
      setError(orderError(issue));
    } finally {
      setWorking(false);
    }
  }

  return <>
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
            {compared && <div role="status">
              Найдено цен: {preview.updates.length}.
               Дополнительных кандидатов: {fallbackCandidates.size}.
              Проверьте автоматически подобранные товары.
            </div>}
            {preview.older > 0 && <div>Пропущено более старых цен: {preview.older}.</div>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" onClick={comparePrices}
                 disabled={working || !file}
                 style={{
                   ...control,
                   background: '#C90020',
                   color: '#FFFFFF',
                   fontWeight: 600,
                   padding: '12px 20px',
                   cursor: 'pointer',
                 }}>
                Автоматически найти цены
              </button>
              <button type="button" onClick={() => void apply(true)} disabled={locked || !changes.length}
                style={control}>Сохранить привязки{changes.length ? ' (' + changes.length + ')' : ''}</button>
              <button type="button" onClick={() => void apply(false)} disabled={locked || !approved.length}
                style={{ ...control, borderColor: colors.primary }}>Обновить цены{approved.length ? ' (' + approved.length + ')' : ''}</button>
            </div>
          </>}
        </div>
      </details>
    </section>
    {renderCatalog(renderSource)}
  </>;
}
