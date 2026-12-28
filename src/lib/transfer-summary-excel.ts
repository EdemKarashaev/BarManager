import * as XLSX from 'xlsx';

type TransferExportRow = {
  sender: string;
  recipient: string;
  date: string;
  product: string;
  unit: string;
  sent_quantity: number;
  received_quantity: number | null;
  label: string;
};

const moscowDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function transferDay(value: Date) {
  const parts = moscowDay.formatToParts(value);
  const get = (type: 'year' | 'month' | 'day') => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function transferExportPeriod(now: Date) {
  const start = transferDay(now);
  const [year, month] = start.split('-').map(Number);
  const end = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  return { start, end };
}

function displayDate(day: string) {
  return day.split('-').reverse().join('.');
}

export function buildTransferXls(rows: readonly TransferExportRow[], period: ReturnType<typeof transferExportPeriod>, recipients?: readonly string[]) {
  const workbook = XLSX.utils.book_new();
  // BIFF8 is limited to 256 columns and 65,536 rows per worksheet, including headers.
  const matrix = recipients && recipients.length <= 126 ? recipients : undefined;
  const perSheet = 65533;
  const baseHeader = ['Отправитель', 'Дата', 'Наименование', 'Ед.'];
  const periodTitle = `${displayDate(period.start)} – ${displayDate(period.end)}`;

  for (let offset = 0; offset < Math.max(rows.length, 1); offset += perSheet) {
    const part = rows.slice(offset, offset + perSheet);
    let sheet: XLSX.WorkSheet;
    if (matrix) {
      const groups = new Map(matrix.map((name, index) => [name, index]));
      const header = [...baseHeader, ...matrix.flatMap(name => [name, ''])];
      const subheader = ['', '', '', '', ...matrix.flatMap(() => ['Кол-во', 'Приёмка'])];
      const data = part.map(row => {
        const cells: (string | number)[] = new Array(header.length).fill('');
        cells.splice(0, 4, row.sender, row.date, row.product, row.unit);
        const column = 4 + 2 * groups.get(row.recipient)!;
        cells[column] = row.sent_quantity;
        cells[column + 1] = row.received_quantity !== null && row.received_quantity !== row.sent_quantity
          ? `${row.label} · факт ${row.received_quantity}` : row.label;
        return cells;
      });
      sheet = XLSX.utils.aoa_to_sheet([[periodTitle], header, subheader, ...data]);
      sheet['!merges'] = matrix.map((_, index) => ({
        s: { r: 1, c: 4 + 2 * index }, e: { r: 1, c: 5 + 2 * index },
      }));
      sheet['!cols'] = [16, 20, 42, 8, ...matrix.flatMap(() => [10, 28])].map(wch => ({ wch }));
    } else {
      sheet = XLSX.utils.aoa_to_sheet([
        [periodTitle],
        ['Отправитель', 'Получатель', 'Дата', 'Наименование', 'Ед.', 'Кол-во', 'Принято', 'Статус'],
        ...part.map(row => [row.sender, row.recipient, row.date, row.product, row.unit,
          row.sent_quantity, row.received_quantity, row.label]),
      ]);
      sheet['!cols'] = [16, 16, 20, 42, 8, 10, 10, 24].map(wch => ({ wch }));
    }
    sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }, ...(sheet['!merges'] ?? [])];
    XLSX.utils.book_append_sheet(workbook, sheet, offset ? `Сводка ${1 + offset / perSheet}` : 'Сводка');
  }

  const dates: string[][] = [['Дата']];
  for (const date = new Date(period.start); date <= new Date(period.end); date.setUTCDate(date.getUTCDate() + 1)) {
    dates.push([displayDate(date.toISOString().slice(0, 10))]);
  }
  const calendar = XLSX.utils.aoa_to_sheet(dates);
  calendar['!cols'] = [{ wch: 16 }];
  XLSX.utils.book_append_sheet(workbook, calendar, 'Даты');

  return XLSX.write(workbook, { type: 'base64', bookType: 'biff8' });
}
