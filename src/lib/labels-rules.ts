import type { Recipe, Variant } from './recipe-model';

export type LabelDraft = {
  recipeId: number;
  variantId: number;
  excludedItemIds: number[];
  yieldAmount: string;
  yieldUnit: string;
};

export function parseLabelAmount(value: string): number | null {
  const text = value.trim().replace(',', '.');

  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;

  const amount = Number(text);

  return Number.isFinite(amount) && amount > 0
    ? amount
    : null;
}

export function createLabelDraft(
  recipe: Recipe,
  variant: Variant,
): LabelDraft {
  return {
    recipeId: recipe.id,
    variantId: variant.id,
    excludedItemIds: [],
    yieldAmount: variant.yield_amount === null
      ? ''
      : String(variant.yield_amount),
    yieldUnit: variant.yield_unit || '',
  };
}

export function toggleLabelIngredient(
  draft: LabelDraft,
  itemId: number,
): LabelDraft {
  return {
    ...draft,
    excludedItemIds: draft.excludedItemIds.includes(itemId)
      ? draft.excludedItemIds.filter(id => id !== itemId)
      : [...draft.excludedItemIds, itemId],
  };
}

export function labelIngredients(
  variant: Variant,
  draft: LabelDraft,
) {
  return variant.items.filter(
    item => !draft.excludedItemIds.includes(item.id),
  );
}

export function labelWasModified(
  variant: Variant,
  draft: LabelDraft,
): boolean {
  return (
    variant.items.some(
      item => draft.excludedItemIds.includes(item.id),
    ) ||
    parseLabelAmount(draft.yieldAmount) !== variant.yield_amount ||
    draft.yieldUnit.trim() !== (variant.yield_unit || '').trim()
  );
}

export function labelProductName(
  recipe: Recipe,
  variant: Variant,
  draft: LabelDraft,
): string {
  const name = recipe.name?.trim() || 'Без названия';

  if (
    labelWasModified(variant, draft) &&
    !/^пф(?:\s|[.\-]|$)/i.test(name)
  ) {
    return `ПФ ${name}`;
  }

  return name;
}

export function labelComposition(
  variant: Variant,
  draft: LabelDraft,
): string {
  return labelIngredients(variant, draft)
    .map(item => item.ingredient?.name?.trim())
    .filter(Boolean)
    .join(', ');
}

export function validateLabelDraft(
  variant: Variant,
  draft: LabelDraft,
): string | null {
  const items = labelIngredients(variant, draft);

  if (!items.length) {
    return 'Выберите хотя бы один ингредиент.';
  }

  if (items.some(item => !item.ingredient?.name?.trim())) {
    return 'В составе есть ингредиент без названия.';
  }

  if (parseLabelAmount(draft.yieldAmount) === null) {
    return 'Укажите корректный выход порции.';
  }

  if (!draft.yieldUnit.trim()) {
    return 'Укажите единицу измерения.';
  }

  return null;
}
