import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import * as XLSX from 'xlsx';
import { formatAmount, statusLabels, type Recipe, type RecipeStep } from './recipe-model';
import { recipeSection } from './recipe-sections';

type ExportSteps = Record<string, RecipeStep[]>;
type ExportRow = (string | number)[];

export function recipeExportRows(recipe: Recipe, steps: ExportSteps): ExportRow[] {
  const rows: ExportRow[] = [[recipe.name || 'Без названия']];
  if (recipe.archived_at || recipe.admin_only) rows.push(['Архив']);
  else if (recipe.status !== 'active') rows.push([statusLabels[recipe.status]]);
  if (recipe.description) rows.push([recipe.description]);

  for (const variant of recipe.variants) {
    rows.push([variant.name, 'Выход', variant.yield_amount ?? '', variant.yield_unit ?? '']);
    if (variant.items.length) {
      rows.push(['Ингредиент', 'Количество', 'Ед. изм.', 'Примечание']);
      for (const item of variant.items) {
        rows.push([item.ingredient?.name ?? 'Без названия', item.quantity ?? '', item.unit ?? '', item.notes ?? '']);
      }
    }
  }
  if (recipe.preparation_method) rows.push(['Технология', recipe.preparation_method]);
  for (const [index, step] of (steps[recipe.id] ?? []).entries()) {
    if (step.instruction) rows.push(['Шаг ' + (index + 1), step.instruction]);
  }
  if (recipe.serving_notes) rows.push(['Подача', recipe.serving_notes]);
  rows.push([]);
  return rows;
}

function groupBySection(recipes: Recipe[]) {
  const groups = new Map<string, Recipe[]>();
  for (const recipe of recipes) {
    const section = recipeSection(recipe);
    const group = groups.get(section) ?? [];
    group.push(recipe);
    groups.set(section, group);
  }
  return groups;
}

export function buildRecipeXls(recipes: Recipe[], steps: ExportSteps): ArrayBuffer {
  const book = XLSX.utils.book_new();
  for (const [section, cards] of groupBySection(recipes)) {
    const rows = [[section], [], ...cards.flatMap((card) => recipeExportRows(card, steps))];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = [{ wch: 48 }, { wch: 50 }, { wch: 16 }, { wch: 32 }];
    const tab = section.replace(/[:\\/?*[\]]/g, ' ').replace(/^'+|'+$/g, '').trim();
    XLSX.utils.book_append_sheet(book, sheet, tab.slice(0, 27) || 'ТТК', true);
  }
  return XLSX.write(book, { type: 'array', bookType: 'biff8' });
}

function pdfRecipe(recipe: Recipe, steps: ExportSteps): Content[] {
  const contents: Content[] = [{ text: recipe.name || 'Без названия', style: 'cardTitle' }];
  const status = recipe.archived_at || recipe.admin_only ? 'Архив' : statusLabels[recipe.status];
  if (status) contents.push({ text: status, style: 'muted' });
  if (recipe.description) contents.push({ text: recipe.description, margin: [0, 4, 0, 4] });
  for (const variant of recipe.variants) {
    const yieldText = variant.yield_amount === null ? '' : ' · выход ' + formatAmount(variant.yield_amount, variant.yield_unit);
    contents.push({ text: (variant.name || 'Рецептура') + yieldText, style: 'variant' });
    if (variant.items.length) {
      contents.push({
        layout: 'lightHorizontalLines',
        table: {
          headerRows: 1,
          widths: ['*', 52, 50, '*'],
          body: [
            ['Ингредиент', 'Кол-во', 'Ед. изм.', 'Примечание'].map((text) => ({ text, bold: true })),
            ...variant.items.map((item) => [
              item.ingredient?.name ?? 'Без названия', item.quantity === null ? '' : String(item.quantity),
              item.unit || '', item.notes || '',
            ]),
          ],
        },
      });
    }
  }
  if (recipe.preparation_method) {
    contents.push({ text: 'Технология', style: 'variant' }, { text: recipe.preparation_method });
  }
  for (const [index, step] of (steps[recipe.id] ?? []).entries()) {
    if (step.instruction) contents.push({ text: (index + 1) + '. ' + step.instruction });
  }
  if (recipe.serving_notes) {
    contents.push({ text: 'Подача', style: 'variant' }, { text: recipe.serving_notes });
  }
  return contents;
}

export function recipePdfDefinition(recipes: Recipe[], steps: ExportSteps): TDocumentDefinitions {
  const content: Content[] = [{ text: 'Технологические карты', style: 'title' }];
  for (const [section, cards] of groupBySection(recipes)) {
    content.push({ text: section, style: 'section' });
    content.push(...cards.flatMap((recipe) => pdfRecipe(recipe, steps)));
  }
  return {
    content,
    pageSize: 'A4',
    pageMargins: [34, 30, 34, 34],
    info: { title: 'Технологические карты Bar Manager' },
    defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.15 },
    styles: {
      title: { fontSize: 22, bold: true, margin: [0, 0, 0, 12] },
      section: { fontSize: 16, bold: true, color: '#A0001B', margin: [0, 12, 0, 4] },
      cardTitle: { fontSize: 13, bold: true, margin: [0, 10, 0, 2] },
      variant: { fontSize: 10, bold: true, margin: [0, 5, 0, 2] },
      muted: { color: '#666666', fontSize: 9 },
    },
    footer: (page, total) => ({
      text: page + ' / ' + total, alignment: 'right', color: '#666666', margin: [34, 10, 34, 0],
    }),
  };
}
