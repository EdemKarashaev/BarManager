import * as XLSX from 'xlsx';
import { shareBase64 } from '@/lib/order-excel-export';
import { writeoffDateLabel, writeoffMonthDays, type WriteoffDay, type WriteoffRule } from '@/lib/writeoffs';

export async function exportWriteoffs(
  restaurant: string, month: string, rows: WriteoffRule[], days: WriteoffDay[],
) {
  const dates = writeoffMonthDays(month);
  const byDate = new Map(days.map(day => [day.work_date, day]));
  const grid = [
    [restaurant, month],
    ['Статус', '', '', '', '', ...dates.map(date => {
      const status = byDate.get(date)?.status;
      return status === 'approved' ? 'Подтверждено' : status === 'pending' ? 'На проверке' : '';
    })],
    ['Позиция', 'Ед.', 'Раздел', 'Автозначение', 'Порог', ...dates.map(writeoffDateLabel), 'Итого подтверждено'],
    ...rows.map(row => [
      row.name, row.unit, row.category, row.default_quantity, row.threshold,
      ...dates.map(date => byDate.get(date)?.entries[row.item_key]?.quantity ?? null),
      Number(days.reduce((sum, day) => (
        sum + (day.status === 'approved' ? day.entries[row.item_key]?.quantity ?? 0 : 0)
      ), 0).toFixed(6)),
    ]),
  ];
  const details = [
    ['Дата', 'Позиция', 'Ед.', 'Количество', 'Статус', 'Комментарий', 'Фото'],
    ...days.flatMap(day => Object.entries(day.entries).map(([key, entry]) => {
      const row = rows.find(item => item.item_key === key);
      return [
        writeoffDateLabel(day.work_date), row?.name ?? entry.name, row?.unit ?? entry.unit,
        entry.quantity, day.status === 'approved' ? 'Подтверждено' : 'На проверке',
        entry.comment, entry.photo ? 'Прикреплено в Bar Manager' : '',
      ];
    })),
  ];
  const workbook = XLSX.utils.book_new();
  const monthly = XLSX.utils.aoa_to_sheet(grid);
  monthly['!cols'] = [44, 8, 24, 17, 12, ...dates.map(() => 17), 23].map(wch => ({ wch }));
  const detail = XLSX.utils.aoa_to_sheet(details);
  detail['!cols'] = [14, 44, 8, 14, 18, 60, 32].map(wch => ({ wch }));
  XLSX.utils.book_append_sheet(workbook, monthly, 'Списания');
  XLSX.utils.book_append_sheet(workbook, detail, 'Подробности');
  await shareBase64(
    XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' }),
    `Списания_${restaurant.replace(/[^\p{L}\p{N} _-]/gu, '_')}_${month}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Сохранить списания',
  );
}
