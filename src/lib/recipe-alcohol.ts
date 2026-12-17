export type AlcoholComponent = {
  quantity: number;
  unit: string;
  abv: number;
  density?: number;
};

export function alcoholVolumeMl(
  quantity: number,
  unit: string,
  density?: number,
): number | null {
  if (!Number.isFinite(quantity) || quantity < 0) {
    return null;
  }

  const normalized = unit.trim()
    .toLowerCase()
    .replace(/\.$/, '');

  switch (normalized) {
    case 'мл':
      return quantity;

    case 'л':
      return quantity * 1000;

    case 'г':
    case 'гр':
    case 'кг':
      if (
        density === undefined ||
        !Number.isFinite(density) ||
        density <= 0
      ) return null;

      return quantity *
        (normalized === 'кг' ? 1000 : 1) / density;

    default:
      return null;
  }
}

export function calculateAlcoholStrength(
  components: AlcoholComponent[],
  yieldAmount: number,
  yieldUnit: string,
  yieldDensity?: number,
  alcoholYieldMl?: number,
): number | null {
  if (!components.length) return null;

  const output = alcoholVolumeMl(
    yieldAmount,
    yieldUnit,
    yieldDensity,
  );

  if (output === null || output <= 0) return null;

  let ethanol = 0;
  let inputAlcoholMl = 0;

  for (const component of components) {
    if (
      !Number.isFinite(component.abv) ||
      component.abv < 0 ||
      component.abv > 100 ||
      !Number.isFinite(component.quantity) ||
      component.quantity < 0
    ) return null;

    if (component.abv === 0) continue;

    const volume = alcoholVolumeMl(
      component.quantity,
      component.unit,
      component.density,
    );

    if (volume === null) return null;

    inputAlcoholMl += volume;
    ethanol += volume * component.abv / 100;
  }

  if (alcoholYieldMl !== undefined) {
    if (!Number.isFinite(alcoholYieldMl) || alcoholYieldMl <= 0 || alcoholYieldMl > output || inputAlcoholMl <= 0) return null;
    ethanol *= alcoholYieldMl / inputAlcoholMl;
  }
  const theoretical = ethanol / output * 100;

  if (!Number.isFinite(theoretical) ||
      theoretical > 100) return null;

  return Math.round(
    Math.max(0, theoretical) * 10
  ) / 10;
}

export function formatAlcoholStrength(
  value: number,
): string {
  return `${String(value).replace('.', ',')}% об.`;
}


export function calculateVariantAlcohol(
  variant: import('./recipe-model').Recipe['variants'][number],
): number | null {
  if (variant.alcohol_calculation_enabled === false) return null;
  const output = variant.batch_yield_ml;
  const base = variant.alcohol_yield_ml;
  if (base == null) return null;

  if (output == null || !Number.isFinite(output) || output <= 0) {
    return null;
  }

  const components: AlcoholComponent[] = [];

  for (const item of variant.items) {
    const alcohol = item.ingredient?.alcohol;

    if (!alcohol || item.quantity == null) {
      return null;
    }

    components.push({
      quantity: item.quantity,
      unit: item.unit ?? '',
      abv: alcohol.abv,
      density: alcohol.density_g_ml ?? undefined,
    });
  }

  if (!components.some(c => c.abv > 0 && c.quantity > 0)) {
    return null;
  }

  return calculateAlcoholStrength(
    components,
    output,
    'мл',
    undefined,
    base,
  );
}
