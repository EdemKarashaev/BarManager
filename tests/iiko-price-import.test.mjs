import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { findSimilarIikoMatches, iikoEligibleSource, previewIikoPrices, readIikoPrices, suggestIikoLinks } from '../src/lib/iiko-price-import.ts';

const columns = [
  'Номенклатура ресторана', 'Поставщик', 'Номенклатура поставщика',
  'Ед. изм. поставщика', 'Дата поставки', 'Цена поставщика', 'Последняя цена', 'Ресторан', 'Номер накладной',
];
const receipt = (date, price, location = 'Ресторан A', unit = 'бут (1 л)') =>
  ['АПЕРОЛЬ(01023)', 'ЦентроБалт(7825107438/780245001)', 'Апероль(0811089z)', unit,
    date, price, 999, location, 'DX-42'];
const aliases = [{ supplier_id: 'supplier', inn: '7825107438' }];

function report(rows, bookType) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([columns, ...rows]), 'iiko');
  return readIikoPrices(XLSX.write(book, { type: 'array', bookType }));
}

function preview(prices, last = [], supplier = 'supplier', priceCheck) {
  const links = prices.map((line) => ({
    source_key: line.key, product_id: 'p', supplier_id: 'supplier',
  }));
  return previewIikoPrices(prices, links, [{ id: 'p', supplier_id: supplier, unit_price: '150.00', price_check: priceCheck }], last, aliases);
}

for (const type of ['biff8', 'xlsx']) {
  test('reads the newest supplier price across restaurants from ' + type, () => {
    const parsed = report([
      receipt('2026-11-30', 150),
      receipt('02.12.2026', 178.6, 'Ресторан B'),
      receipt('2026-12-01', 170),
      receipt('2026-12-02', 600, 'Ресторан A', ''),
    ], type);
    assert.equal(parsed.scanned, 4);
    assert.equal(parsed.skipped, 1);
    assert.equal(parsed.prices.length, 1);
    assert.deepEqual(parsed.prices[0].invoices, ['DX-42 · Ресторан B']);
    assert.deepEqual(preview(parsed.prices).updates, [
      {
        product_id: 'p', supplier_id: 'supplier', expected_price: '150.00', price: '178.60',
        date: '2026-12-02', source_keys: [parsed.prices[0].key],
        invoices: ['DX-42 · Ресторан B'],
      },
    ]);
  });
}

test('requires a decision for competing prices on the most recent date', () => {
  const parsed = report([
    receipt('2026-12-01', 170),
    receipt('2026-12-02', 178.6),
    receipt('2026-12-02', 180, 'Ресторан B'),
  ], 'biff8');
  assert.deepEqual(preview(parsed.prices).conflicts, ['p']);
  assert.deepEqual(preview(parsed.prices).updates, []);
});

test('preserves newer imports and invalidates mappings after a supplier change', () => {
  const parsed = report([receipt('2026-12-01', 170)], 'biff8');
  const last = [{ product_id: 'p', date: '2026-12-02', price: '178.60' }];
  assert.equal(preview(parsed.prices, last).older, 1);
  assert.deepEqual(preview(parsed.prices, last).updates, []);
  assert.equal(preview(parsed.prices, [], 'new supplier').unlinked, 1);
});

test('excludes a receipt from an unrelated supplier even when a product link is present', () => {
  const row = receipt('2026-12-02', 1672);
  row[0] = 'Вино игристое(5157081)';
  row[1] = 'Неско(7806045105/470601001)';
  row[2] = 'Мартини Асти(001)';
  const parsed = report([row], 'biff8');
  assert.equal(iikoEligibleSource(parsed.prices[0], 'supplier', aliases), false);
  assert.equal(preview(parsed.prices).unlinked, 1);
  assert.deepEqual(preview(parsed.prices).updates, []);
});

test('keeps invoice numbers only for the selected receipt date', () => {
  const rows = [
    receipt('2026-12-01', 145),
    receipt('2026-12-02', 150, 'Ресторан B'),
    receipt('2026-12-02', 150, 'Ресторан C'),
  ];
  rows[1][8] = 'DX-43';
  rows[2][8] = '';
  const { prices } = report(rows, 'biff8');
  assert.deepEqual(preview(prices).updates[0].invoices, ['DX-43 · Ресторан B']);
});

test('accepts a matching receipt to restore a missing invoice but preserves a manual check', () => {
  const { prices } = report([receipt('2026-12-02', 150)], 'biff8');
  const last = [{ product_id: 'p', date: '2026-12-02', price: '150.00' }];
  const imported = { source: 'iiko', receipt_date: '2026-12-02', invoices: [] };
  assert.deepEqual(preview(prices, last, 'supplier', imported).updates[0].invoices, ['DX-42 · Ресторан A']);
  assert.equal(preview(prices, last, 'supplier', { ...imported, source: 'manual' }).unchanged, 1);
  assert.equal(preview(prices, last, 'supplier', { ...imported, invoices: ['DX-42'] }).unchanged, 1);
});

test('suggests a link only when name, supplier and unit identify one catalog position', () => {
  const { prices } = report([receipt('2026-12-02', 150)], 'xlsx');
  const line = prices[0];
  const product = { id: 'p', name: 'Апероль', supplier_id: 'supplier', unit: 'бут (1 л)',
    is_active: true, unit_price: null };
  assert.deepEqual(suggestIikoLinks(prices, [product], aliases, new Set()), [
    { source_key: line.key, product_id: 'p', supplier_id: 'supplier' },
  ]);
  assert.deepEqual(suggestIikoLinks(prices, [product], aliases, new Set([line.key])), []);
  assert.deepEqual(suggestIikoLinks(prices, [{ ...product, unit: 'бут (0,7 л)' }], aliases, new Set()), []);
  assert.deepEqual(suggestIikoLinks(prices, [product, { ...product, id: 'duplicate' }], aliases, new Set()), []);
});

test('allows an empty catalog price to be accepted again from the last receipt', () => {
  const { prices } = report([receipt('2026-12-02', 150)], 'xlsx');
  const links = [{ source_key: prices[0].key, product_id: 'p', supplier_id: 'supplier' }];
  const last = [{ product_id: 'p', date: '2026-12-02', price: '150.00' }];
  const products = [{ id: 'p', supplier_id: 'supplier', unit_price: null }];
  assert.equal(previewIikoPrices(prices, links, products, last, aliases).updates[0].price, '150.00');
  const conflicting = [{ ...last[0], price: '151.00' }];
  assert.deepEqual(previewIikoPrices(prices, links, products, conflicting, aliases).updates, []);
});


test('finds catalog candidates for a supplier description without silently linking them', () => {
  const row = receipt('2026-12-02', 728, 'Ресторан A', 'бут (0.7 л)');
  row[0] = 'ДЖИН ХАУЗ/ БОСФОРД(06802)';
  row[2] = 'Джин "БОСФОРД"(0100606940280000258)';
  const { prices } = report([row], 'xlsx');
  const catalog = [
    { id: 'matching', name: 'Джин босфорт 0,7', supplier_id: 'supplier', unit: 'ед. заказа', is_active: true },
    { id: 'other-pack', name: 'Джин босфорт 1 л', supplier_id: 'supplier', unit: 'ед. заказа', is_active: true },
    { id: 'other-supplier', name: 'Джин босфорт', supplier_id: 'other', unit: 'ед. заказа', is_active: true },
  ];
  assert.deepEqual(findSimilarIikoMatches(prices, catalog, aliases, new Set()).map(({ product }) => product.id), ['matching']);
  assert.deepEqual(findSimilarIikoMatches(prices, catalog, aliases, new Set([prices[0].key])), []);
  assert.deepEqual(previewIikoPrices(prices, [], catalog, [], aliases).updates, []);
});
