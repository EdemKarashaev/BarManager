import * as XLSX from 'xlsx';
import type { CatalogProduct } from './orders-api';

const headers = [
  'номенклатура ресторана', 'поставщик', 'номенклатура поставщика',
  'ед. изм. поставщика', 'дата поставки', 'цена поставщика',
] as const;
const rowLimit = 50_000;

export type ReceiptPrice = {
  key: string;
  label: string;
  supplierInn: string;
  item: string;
  supplier: string;
  article: string;
  unit: string;
  date: string;
  prices: string[];
  invoices: string[];
  invalid: boolean;
};

const clean = (value: unknown) =>
  String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
const code = (value: string) => value.match(/\(([^()]*)\)\s*$/)?.[1]?.trim().toUpperCase();

function receiptDate(value: unknown, date1904: boolean): string {
  const text = clean(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const ru = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
  const excel = typeof value === 'number' ? XLSX.SSF.parse_date_code(value, { date1904 }) : null;
  const parts = iso?.slice(1) ?? ru?.slice(1).reverse() ??
    (excel ? [excel.y, excel.m, excel.d] : []);
  if (parts.length !== 3) return '';
  const [year, month, day] = parts.map(Number);
  const formatted = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 2000 && year < 2100 && date.toISOString().slice(0, 10) === formatted
    ? formatted : '';
}

function receiptPrice(value: unknown): string {
  const text = clean(value).replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return '';
  const amount = Number(text);
  return amount > 0 ? amount.toFixed(2) : '';
}

export function readIikoPrices(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const xls = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (bytes.length > 10 * 1024 * 1024 ||
      (!xls.every((byte, i) => bytes[i] === byte) && !(bytes[0] === 80 && bytes[1] === 75))) {
    throw new Error('Выберите выгрузку Excel (.xls или .xlsx) размером до 10 МБ.');
  }
  const book = XLSX.read(buffer, { type: 'array', sheetRows: rowLimit + 2, cellFormula: false, cellHTML: false });
  const prices = new Map<string, ReceiptPrice>();
  const date1904 = book.Workbook?.WBProps?.date1904 === true;
  let scanned = 0;
  let skipped = 0;
  let matchedSheet = false;
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name];
    if (!sheet['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    if (range.e.c > 100) throw new Error('Слишком много столбцов в отчёте iiko.');
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, blankrows: false });
    const fields = rows[0]?.map((value) => clean(value).toLowerCase()) ?? [];
    const indexes = headers.map((header) => fields.indexOf(header));
    const invoiceIndex = fields.indexOf('номер накладной');
    const locationIndex = fields.indexOf('ресторан');
    if (indexes.some((index) => index < 0)) continue;
    matchedSheet = true;
    for (const row of rows.slice(1)) {
      if (++scanned > rowLimit) throw new Error('Выгрузите из iiko отчёт не более чем на 50 000 строк.');
      const [item, supplier, sku, unit, dateValue, priceValue] = indexes.map((index) => row[index]);
      const supplierName = clean(supplier);
      const itemName = clean(item);
      const skuName = clean(sku);
      const normalizedUnit = clean(unit).toLowerCase().replace(/\.$/, '');
      const inn = code(supplierName)?.match(/^(\d{10}|\d{12})(?:\/\d{9})?$/)?.[1];
      const restaurantCode = code(itemName);
      const supplierCode = code(skuName);
      if (!inn || !restaurantCode || !supplierCode || !normalizedUnit) {
        skipped++;
        continue;
      }

      const key = JSON.stringify([inn, restaurantCode, supplierCode, normalizedUnit]);
      const date = receiptDate(dateValue, date1904);
      const price = receiptPrice(priceValue);
      const label = [itemName, supplierName, skuName, clean(unit)].join(' · ');
      const invoiceNumber = clean(row[invoiceIndex]);
      const location = clean(row[locationIndex]);
      const invoice = invoiceNumber && (location ? invoiceNumber + ' · ' + location : invoiceNumber);
      const group = prices.get(key) ?? {
        key, label, supplierInn: inn, item: itemName, supplier: supplierName,
        article: skuName, unit: clean(unit), date: '', prices: [], invoices: [], invalid: false,
      };
      if (!date) group.invalid = true;
      else if (date >= group.date) {
        if (date > group.date) {
          group.date = date;
          group.prices = [];
          group.invoices = [];
        }
        if (!group.prices.includes(price)) group.prices.push(price);
        if (invoice && !group.invoices.includes(invoice)) group.invoices.push(invoice);
      }
      prices.set(key, group);
    }
  }
  if (!matchedSheet || !prices.size) throw new Error('Не найдены строки поставок в формате отчёта iiko.');
  return { scanned, skipped, prices: [...prices.values()].sort((a, b) => a.label.localeCompare(b.label, 'ru')) };
}

export type PriceImportLink = { source_key: string; product_id: string; supplier_id: string };
export type PriceImportLast = { product_id: string; date: string; price: string };
export type IikoSupplierAlias = { supplier_id: string; inn: string };
type ProductPrice = Pick<CatalogProduct, 'id' | 'supplier_id' | 'unit_price' | 'price_check'>;

export function iikoEligibleSource(
  line: ReceiptPrice,
  supplierId: string | null | undefined,
  aliases: IikoSupplierAlias[],
) {
  return aliases.some((alias) => alias.supplier_id === supplierId && alias.inn === line.supplierInn);
}

const comparableName = (value: string) => clean(value).toLowerCase().replace(/ё/g, 'е');
const comparableUnit = (value: string) => comparableName(value).replace(/\.$/, '');

export function suggestIikoLinks(
  lines: ReceiptPrice[], products: CatalogProduct[], aliases: IikoSupplierAlias[],
  excludedKeys: Set<string>,
): PriceImportLink[] {
  const suppliersByInn = new Map<string, Set<string>>();
  for (const alias of aliases) {
    const suppliers = suppliersByInn.get(alias.inn) ?? new Set<string>();
    suppliers.add(alias.supplier_id);
    suppliersByInn.set(alias.inn, suppliers);
  }
  const candidates = new Map<string, CatalogProduct[]>();
  for (const product of products) {
    if (!product.is_active || !product.supplier_id) continue;
    const key = JSON.stringify([product.supplier_id, comparableName(product.name), comparableUnit(product.unit)]);
    const group = candidates.get(key) ?? [];
    group.push(product);
    candidates.set(key, group);
  }

  return lines.flatMap((line) => {
    if (excludedKeys.has(line.key) || line.invalid || line.prices.length !== 1 || !line.prices[0]) return [];
    const name = comparableName(line.item.replace(/\s*\([^()]*\)\s*$/, ''));
    const matches = [...(suppliersByInn.get(line.supplierInn) ?? [])].flatMap((supplierId) =>
      candidates.get(JSON.stringify([supplierId, name, comparableUnit(line.unit)])) ?? [],
    );
    const [product] = matches;
    return matches.length === 1 && product.supplier_id && !product.price_check
      ? [{ source_key: line.key, product_id: product.id, supplier_id: product.supplier_id }]
      : [];
  });
}

type SimilarIikoMatch = { line: ReceiptPrice; product: CatalogProduct; score: number };

function nameBigrams(name: string) {
  const text = comparableName(name).replace(/[^\p{L}]/gu, '');
  return new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, index) =>
    text.slice(index, index + 2)));
}

function nameSimilarity(left: Set<string>, right: Set<string>) {
  if (left.size < 3 || right.size < 3) return 0;
  let common = 0;
  for (const pair of left) if (right.has(pair)) common++;
  return 2 * common / (left.size + right.size);
}

function packageSize(text: string, useBareDecimal = false) {
  const values = new Set<string>();
  for (const [, number, unit] of comparableName(text).matchAll(
    /(\d+(?:[.,]\d+)?)\s*(мл|ml|л|l|кг|kg|г|g)(?![\p{L}\d])/gu,
  )) {
    const mass = ['г', 'g', 'кг', 'kg'].includes(unit);
    const scale = ['л', 'l', 'кг', 'kg'].includes(unit) ? 1000 : 1;
    values.add((mass ? 'g:' : 'ml:') + Math.round(Number(number.replace(',', '.')) * scale));
  }
  if (values.size === 1) return [...values][0];
  const bare = useBareDecimal && values.size === 0 && text.match(/(?:^|\s)([01][.,]\d{1,2})$/);
  return bare ? 'unknown:' + Math.round(Number(bare[1].replace(',', '.')) * 1000) : undefined;
}

export function findSimilarIikoMatches(
  lines: ReceiptPrice[], products: CatalogProduct[], aliases: IikoSupplierAlias[],
  excludedKeys: ReadonlySet<string>,
): SimilarIikoMatch[] {
  const productsBySupplier = new Map<string, { product: CatalogProduct; name: Set<string>; size?: string }[]>();
  for (const product of products) {
    if (!product.is_active || !product.supplier_id) continue;
    const group = productsBySupplier.get(product.supplier_id) ?? [];
    group.push({ product, name: nameBigrams(product.name), size: packageSize(product.name, true) });
    productsBySupplier.set(product.supplier_id, group);
  }
  const eligible = new Map<string, Set<string>>();
  for (const alias of aliases) {
    const suppliers = eligible.get(alias.inn) ?? new Set<string>();
    suppliers.add(alias.supplier_id);
    eligible.set(alias.inn, suppliers);
  }

  return lines.flatMap((line) => {
    const suppliers = eligible.get(line.supplierInn);
    if (!suppliers || excludedKeys.has(line.key) || line.invalid || !line.date ||
        line.prices.length !== 1 || !line.prices[0]) return [];
    const article = nameBigrams(line.article.replace(/\s*\([^()]*\)\s*$/, ''));
    const restaurantItem = nameBigrams(line.item.replace(/\s*\([^()]*\)\s*$/, ''));
    const size = packageSize(line.unit) ?? packageSize(line.article);
    return [...suppliers].flatMap((supplierId) =>
      (productsBySupplier.get(supplierId) ?? []).flatMap(({ product, name, size: catalogSize }) => {
        if (size && catalogSize && size !== catalogSize &&
            catalogSize !== 'unknown:' + size.split(':')[1]) return [];
        const score = Math.max(nameSimilarity(name, article), 0.9 * nameSimilarity(name, restaurantItem));
        return score >= 0.53 ? [{ line, product, score }] : [];
      }),
    ).sort((a, b) => b.score - a.score).slice(0, 3);
  }).sort((a, b) => b.score - a.score || b.line.date.localeCompare(a.line.date));
}

export function previewIikoPrices(
  prices: ReceiptPrice[], links: PriceImportLink[], products: ProductPrice[], lastImports: PriceImportLast[],
  aliases: IikoSupplierAlias[],
) {
  const byKey = new Map(links.map((link) => [link.source_key, link]));
  const byProduct = new Map(products.map((product) => [product.id, product]));
  const last = new Map(lastImports.map((entry) => [entry.product_id, entry]));
  const groups = new Map<string, ReceiptPrice[]>();
  let unlinked = 0;
  for (const price of prices) {
    const link = byKey.get(price.key);
    if (!link || byProduct.get(link.product_id)?.supplier_id !== link.supplier_id ||
        !iikoEligibleSource(price, link.supplier_id, aliases)) {
      unlinked++;
      continue;
    }
    const group = groups.get(link.product_id) ?? [];
    group.push(price);
    groups.set(link.product_id, group);
  }

  const updates = [];
  const conflicts: string[] = [];
  let older = 0;
  let unchanged = 0;
  for (const [id, group] of groups) {
    const product = byProduct.get(id);
    if (!product?.supplier_id) continue;
    const date = group.reduce((latest, line) => line.date > latest ? line.date : latest, '');
    const latest = group.filter((line) => line.date === date);
    const values = new Set(latest.flatMap((line) => line.prices));
    const [price] = values;
    const previous = last.get(id);
    if (group.some((line) => line.invalid) || values.size !== 1 || !price ||
        (date === previous?.date && Number(price) !== Number(previous.price))) {
      conflicts.push(id);
      continue;
    }
    const invoices = [...new Set(latest.flatMap((line) => line.invoices)
      .map((invoice) => Array.from(invoice).slice(0, 160).join('')))].slice(0, 20);
    const check = product.price_check;
    const fillsMissingInvoice = previous?.date === date && invoices.length > 0 &&
      product.unit_price !== null && Number(product.unit_price) === Number(price) &&
      check?.source === 'iiko' && check.receipt_date === date && check.invoices.length === 0;
    const restoresClearedPrice = previous?.date === date && product.unit_price === null;
    if (previous && date <= previous.date && !fillsMissingInvoice && !restoresClearedPrice) {
      if (date === previous.date) unchanged++;
      else older++;
      continue;
    }
    updates.push({
      product_id: id, supplier_id: product.supplier_id, expected_price: product.unit_price, price, date,
      source_keys: latest.map((line) => line.key), invoices,
    });
  }
  return { updates, conflicts, unlinked, older, unchanged };
}
