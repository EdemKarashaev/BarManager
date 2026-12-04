import {
  iikoEligibleSource,
  type ReceiptPrice,
  type IikoSupplierAlias,
} from './iiko-price-import';

export function normalizePriceName(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[^a-zа-я0-9.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function removeCode(value: string) {
  return value.replace(/\s*\([^()]*\)\s*$/, '');
}

function tokens(value: string) {
  return [...new Set(
    normalizePriceName(value)
      .split(' ')
      .filter(word =>
        word.length > 1 &&
        /[a-zа-я]/.test(word) &&
        ![
          'бут', 'шт', 'кг', 'мл',
          'литр', 'вино', 'напиток',
          'упак', 'упаковка'
        ].includes(word)
      )
  )];
}

function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);

  if (!x.length || !y.length) return 0;

  const common = x.filter(word =>
    y.includes(word)
  ).length;

  const coverage = common / x.length;
  const precision = common / y.length;

  const grams = (text: string) =>
    new Set(Array.from(
      { length: Math.max(0, text.length - 1) },
      (_, i) => text.slice(i, i + 2)
    ));

  const gx = grams([...x].sort().join(' '));
  const gy = grams([...y].sort().join(' '));

  const shared = [...gx].filter(
    gram => gy.has(gram)
  ).length;

  const fuzzy = 2 * shared /
    Math.max(1, gx.size + gy.size);

  return coverage * 0.65 +
    precision * 0.10 +
    fuzzy * 0.25;
}

function normalizeUnit(value: string) {
  const unit = normalizePriceName(value)
    .replace(/\./g, '');

  if (/^(ед заказа|единица заказа)$/.test(unit))
    return 'generic';

  if (/^(бут|бутыл|шт|штук|pcs)/.test(unit))
    return 'шт';

  if (/^(кг|kg|килограмм)/.test(unit))
    return 'кг';

  if (/^(л|l|литр|литров)$/.test(unit))
    return 'л';

  if (/^(г|гр|грамм|g)$/.test(unit))
    return 'г';

  return unit;
}

function packageSize(value: string) {
  const text = normalizePriceName(value);

  const match = text.match(
    /(\d+(?:\.\d+)?)\s*(мл|ml|л|l|кг|kg|гр|г|g)(?![a-zа-я])/
  );

  if (!match) return null;

  const quantity = Number(match[1]);
  const unit = match[2];

  if (['л', 'l'].includes(unit))
    return { type: 'volume', value: quantity * 1000 };

  if (['мл', 'ml'].includes(unit))
    return { type: 'volume', value: quantity };

  if (['кг', 'kg'].includes(unit))
    return { type: 'weight', value: quantity * 1000 };

  return { type: 'weight', value: quantity };
}

export function findIikoCandidates(
  product: {
    name: string;
    unit: string;
    supplier_id: string | null;
  },
  lines: ReceiptPrice[],
  aliases: IikoSupplierAlias[],
  includeOtherSuppliers = false,
) {
  const productUnit = normalizeUnit(product.unit);
  const productSize = packageSize(product.name);

  return lines
    .filter(line =>
      !line.invalid &&
      line.prices.length === 1 &&
      Number(line.prices[0]) > 0 &&
      (includeOtherSuppliers ||
        iikoEligibleSource(
          line, product.supplier_id, aliases
        ))
    )
    .map(line => {
      const article = removeCode(line.article);
      const item = removeCode(line.item);

      const articleScore = similarity(
        product.name, article
      );

      const itemScore = similarity(
        product.name, item
      );

      const sourceSize =
        packageSize(line.unit) ??
        packageSize(article) ??
        packageSize(item);

      const sizeConflict = !!(
        productSize &&
        sourceSize &&
        (
          productSize.type !== sourceSize.type ||
          Math.abs(
            productSize.value - sourceSize.value
          ) > 1
        )
      );

      const sizeMatches = !!(
        productSize &&
        sourceSize &&
        !sizeConflict
      );

      const supplierMatches = iikoEligibleSource(
        line, product.supplier_id, aliases
      );

      const unitMatches =
        !sizeConflict &&
        (
          productUnit === 'generic' ||
          productUnit === normalizeUnit(line.unit)
        );

      const score = Math.max(
        articleScore,
        itemScore * 0.65
      );

      return {
        line,
        score: Math.min(
          1,
          Math.max(
            0,
            score +
              (sizeMatches ? 0.08 : 0) -
              (sizeConflict ? 0.30 : 0)
          )
        ),
        supplierMatches,
        unitMatches,
        sizeConflict,
        confidence: 'similar' as const,
      };
    })
    .filter(candidate => candidate.score >= 0.20)
    .sort((a, b) =>
      Number(b.unitMatches) -
        Number(a.unitMatches) ||
      b.score - a.score ||
      Number(b.supplierMatches) -
        Number(a.supplierMatches) ||
      b.line.date.localeCompare(a.line.date)
    )
    .slice(0, 30);
}
