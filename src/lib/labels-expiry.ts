export type ShelfLifeUnit = 'hours' | 'days' | 'months';

export type ShelfLife = {
  amount: number;
  unit: ShelfLifeUnit;
};

export function parseShelfLife(
  value: string | null,
): ShelfLife | null {
  const text = (value || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(',', '.');

  const match = text.match(
    /^(\d+(?:\.\d+)?)\s*(ч|ч\.|час|часа|часов|сутки|суток|сут\.?|день|дня|дней|мес\.?|месяц|месяца|месяцев)$/
  );

  if (!match) return null;

  const amount = Number(match[1]);

  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const rawUnit = match[2];

  const unit: ShelfLifeUnit =
    rawUnit.startsWith('ч')
      ? 'hours'
      : rawUnit.startsWith('м')
        ? 'months'
        : 'days';

  if (unit === 'months' && !Number.isInteger(amount)) {
    return null;
  }

  return { amount, unit };
}

export function calculateLabelExpiry(
  manufacturedAt: Date,
  life: ShelfLife,
): Date | null {
  if (
    !Number.isFinite(manufacturedAt.getTime()) ||
    !Number.isFinite(life.amount) ||
    life.amount <= 0
  ) {
    return null;
  }

  let result: Date;

  if (life.unit === 'months') {
    if (!Number.isInteger(life.amount)) return null;

    // Календарные месяцы по московскому времени.
    const d = new Date(
      manufacturedAt.getTime() + 3 * 3600000
    );

    const day = d.getUTCDate();

    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + life.amount);

    const lastDay = new Date(Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth() + 1,
      0
    )).getUTCDate();

    d.setUTCDate(Math.min(day, lastDay));

    result = new Date(d.getTime() - 3 * 3600000);
  } else {
    const hours = life.unit === 'days'
      ? life.amount * 24
      : life.amount;

    result = new Date(
      manufacturedAt.getTime() + hours * 3600000
    );
  }

  return Number.isFinite(result.getTime())
    ? result
    : null;
}

export function formatLabelDate(date: Date): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

export function formatShelfLife(life: ShelfLife): string {
  const units: Record<ShelfLifeUnit, string> = {
    hours: 'ч.',
    days: 'сут.',
    months: 'мес.',
  };

  return `${life.amount} ${units[life.unit]}`;
}


export function manufacturedDateFields(date: Date) {
  const moscow = new Date(date.getTime() + 3 * 3600000);
  const iso = moscow.toISOString();

  return {
    date: iso.slice(0, 10).split('-').reverse().join('.'),
    time: iso.slice(11, 16),
  };
}

export function parseManufacturedDate(
  date: string,
  time: string,
): Date | null {
  const d = date.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  const t = time.match(/^(\d{2}):(\d{2})$/);

  if (!d || !t) return null;

  const result = new Date(
    `${d[3]}-${d[2]}-${d[1]}T${t[1]}:${t[2]}:00+03:00`
  );

  if (!Number.isFinite(result.getTime())) return null;

  const fields = manufacturedDateFields(result);

  return fields.date === date && fields.time === time
    ? result
    : null;
}
