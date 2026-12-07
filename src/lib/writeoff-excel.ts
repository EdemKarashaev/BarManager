import * as XLSX from 'xlsx';
import { shareBase64 } from '@/lib/order-excel-export';
import {
  changeWriteoffMonth, fetchWriteoffDays, fetchWriteoffRules, writeoffDateLabel, writeoffMonthDays,
  writeoffReportRows, type WriteoffDay, type WriteoffLocation, type WriteoffRule,
} from '@/lib/writeoffs';

function appendRestaurant(
  workbook: XLSX.WorkBook, restaurant: string, month: string, rows: WriteoffRule[], days: WriteoffDay[], showSettings: boolean,
) {
  const dates = writeoffMonthDays(month);
  const byDate = new Map(days.map(day => [day.work_date, day]));
  const settingsHeaders = showSettings ? ['Шаг', 'Автозначение', 'Порог'] : [];
  const grid = [
    [restaurant, month],
    ['Статус', '', '', ...settingsHeaders.map(() => ''), ...dates.map(date => {
      const status = byDate.get(date)?.status;
      return status === 'approved' ? 'Подтверждено' : status === 'pending' ? 'На проверке' : '';
    })],
    [...settingsHeaders, 'Позиция', 'Ед.', 'Раздел', ...dates.map(writeoffDateLabel), 'Итого подтверждено'],
    ...rows.map(row => [
      ...(showSettings ? [row.quantity_step, row.default_quantity, row.threshold] : []),
      row.name, row.unit, row.category,
      ...dates.map(date => byDate.get(date)?.entries[row.item_key]?.quantity ?? null),
      Number(days.reduce((sum, day) => (
        sum + (day.status === 'approved' ? day.entries[row.item_key]?.quantity ?? 0 : 0)
      ), 0).toFixed(6)),
    ]),
  ];
  const byItem = new Map(rows.map(row => [row.item_key, row]));
  const details = [
    ['Дата', 'Позиция', 'Ед.', 'Количество', 'Статус', 'Комментарий', 'Фото'],
    ...days.flatMap(day => Object.entries(day.entries).map(([key, entry]) => {
      const row = byItem.get(key);
      return [
        writeoffDateLabel(day.work_date), row?.name ?? entry.name, row?.unit ?? entry.unit,
        entry.quantity, day.status === 'approved' ? 'Подтверждено' : 'На проверке',
        entry.comment, entry.photo ? 'Прикреплено в Bar Manager' : '',
      ];
    })),
  ];
  const monthly = XLSX.utils.aoa_to_sheet(grid);
  monthly['!cols'] = [...(showSettings ? [10, 17, 12] : []), 44, 8, 24, ...dates.map(() => 17), 23].map(wch => ({ wch }));
  const detail = XLSX.utils.aoa_to_sheet(details);
  detail['!cols'] = [14, 44, 8, 14, 18, 60, 32].map(wch => ({ wch }));
  const name = restaurant.replace(/[\\/?*\[\]:]/g, ' ').trim().replace(/^'+|'+$/g, '').trim() || 'Ресторан';
  const detailsSuffix = ' · Подробности';
  XLSX.utils.book_append_sheet(workbook, monthly, name.slice(0, 27), true);
  XLSX.utils.book_append_sheet(workbook, detail, name.slice(0, 27 - detailsSuffix.length) + detailsSuffix, true);
}

export async function exportWriteoffs(locations: WriteoffLocation[], month: string) {
  const reports = await Promise.all(locations.map(async location => {
    const [rules, days] = await Promise.all([
      fetchWriteoffRules(location.id),
      fetchWriteoffDays(location.id, month + '-01', changeWriteoffMonth(month, 1) + '-01'),
    ]);
    return { location, rows: writeoffReportRows(rules, days), days };
  }));

  const workbook = XLSX.utils.book_new();
  reports.forEach(({ location, rows, days }, index) => {
    appendRestaurant(workbook, location.name, month, rows, days, index === 0);
  });
  await shareBase64(
    XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' }),
    `Списания_все_рестораны_${month}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Сохранить списания всех ресторанов',
  );
}
