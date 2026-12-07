import * as XLSX from 'xlsx';
import { shareBase64 } from '@/lib/order-excel-export';
import {
  changeWriteoffMonth, fetchWriteoffDays, fetchWriteoffRules, type WriteoffCatalogItem, type WriteoffLocation,
  writeoffDateLabel, writeoffMonthDays, writeoffReportRows,
} from '@/lib/writeoffs';

export async function exportAllWriteoffs(locations: WriteoffLocation[], month: string, catalog: WriteoffCatalogItem[]) {
  if (!locations.length) throw new Error('Нет ресторанов для выгрузки.');

  const first = month + '-01';
  const end = changeWriteoffMonth(month, 1) + '-01';
  const dates = writeoffMonthDays(month);
  const reports = await Promise.all(locations.map(async location => {
    const [rules, days] = await Promise.all([
      fetchWriteoffRules(location.id), fetchWriteoffDays(location.id, first, end),
    ]);
    const used = new Set(days.flatMap(day => Object.keys(day.entries)));
    const rows = writeoffReportRows(rules, days, catalog).filter(row => !row.is_hidden && (row.is_active || used.has(row.item_key)));
    return { location, days, rows };
  }));

  const workbook = XLSX.utils.book_new();
  const details: (string | number)[][] = [
    ['Ресторан', 'Дата', 'Позиция', 'Ед.', 'Количество', 'Статус', 'Комментарий', 'Фото'],
  ];

  for (const { location, days, rows } of reports) {
    const byDate = new Map(days.map(day => [day.work_date, day]));
    const grid = [
      [location.name, month],
      ['Статус', '', '', ...dates.map(date => {
        const status = byDate.get(date)?.status;
        return status === 'approved' ? 'Подтверждено' : status === 'pending' ? 'На проверке' : '';
      })],
      ['Позиция', 'Ед.', 'Раздел', ...dates.map(writeoffDateLabel), 'Итого подтверждено'],
      ...rows.map(row => [
        row.name, row.unit, row.category,
        ...dates.map(date => byDate.get(date)?.entries[row.item_key]?.quantity ?? null),
        Number(days.reduce((sum, day) => (
          sum + (day.status === 'approved' ? day.entries[row.item_key]?.quantity ?? 0 : 0)
        ), 0).toFixed(6)),
      ]),
    ];
    const monthly = XLSX.utils.aoa_to_sheet(grid);
    monthly['!cols'] = [44, 8, 24, ...dates.map(() => 17), 23].map(wch => ({ wch }));
    const sheetName = location.name.replace(/[:\\/?*\[\]]/g, ' ').trim().slice(0, 31) || 'Ресторан';
    XLSX.utils.book_append_sheet(workbook, monthly, sheetName, true);

    const rowByKey = new Map(rows.map(row => [row.item_key, row]));
    for (const day of days) {
      for (const [key, entry] of Object.entries(day.entries)) {
        const row = rowByKey.get(key);
        if (!row) continue;
        details.push([
          location.name, writeoffDateLabel(day.work_date), row.name, row.unit,
          entry.quantity, day.status === 'approved' ? 'Подтверждено' : 'На проверке',
          entry.comment, entry.photo ? 'Прикреплено в Bar Manager' : '',
        ]);
      }
    }
  }

  const detail = XLSX.utils.aoa_to_sheet(details);
  detail['!cols'] = [20, 14, 44, 8, 14, 18, 60, 32].map(wch => ({ wch }));
  XLSX.utils.book_append_sheet(workbook, detail, 'Подробности', true);
  await shareBase64(
    XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' }),
    `Списания_все_рестораны_${month}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Сохранить списания',
  );
}
