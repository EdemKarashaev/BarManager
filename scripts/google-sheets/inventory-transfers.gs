const TRANSFER_SPREADSHEET_ID = '16np_sQymcag7f5MepimuLeUjKidn3qrk2SB8GNwle2o';
const TRANSFER_SHEET_ID = 1936020411;
const TRANSFER_COLUMNS = 9;
const TRANSFER_STATUSES = {
  pending_receipt: 'Ожидает приёмки',
  pending_sender: 'Есть расхождение',
  disputed: 'Есть расхождение',
  completed: 'Принято',
  cancelled: 'Отменено',
};

function installInventoryTransferSync() {
  syncInventoryTransfers();
  const existing = ScriptApp.getProjectTriggers()
    .some(trigger => trigger.getHandlerFunction() === 'syncInventoryTransfers');
  if (!existing) {
    ScriptApp.newTrigger('syncInventoryTransfers').timeBased().everyMinutes(5).create();
  }
}

function syncInventoryTransfers() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;

  try {
    const settings = PropertiesService.getScriptProperties();
    const url = settings.getProperty('TRANSFER_EXPORT_URL');
    const token = settings.getProperty('TRANSFER_SHEETS_TOKEN');
    if (!url || !token) throw new Error('Укажите TRANSFER_EXPORT_URL и TRANSFER_SHEETS_TOKEN в свойствах скрипта.');

    const response = UrlFetchApp.fetch(url, {
      headers: { Authorization: 'Bearer ' + token },
      muteHttpExceptions: true,
      followRedirects: false,
    });
    if (response.getResponseCode() !== 200) {
      throw new Error('Ошибка выгрузки перемещений, HTTP ' + response.getResponseCode());
    }

    const items = JSON.parse(response.getContentText());
    const rows = items.map(item => {
      const transfer = item.transfer;
      return [
        Utilities.formatDate(new Date(transfer.sent_at), 'Europe/Moscow', 'yyyy-MM-dd HH:mm'),
        transferSheetText(transfer.sender.name),
        transferSheetText(transfer.recipient.name),
        transferSheetText(item.product.name),
        transferSheetText(item.product.unit),
        item.sent_quantity,
        item.received_quantity ?? '',
        transferSheetText(TRANSFER_STATUSES[transfer.status] ?? transfer.status),
        transfer.id,
      ];
    });

    const spreadsheet = SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID);
    const sheet = spreadsheet.getSheets().find(tab => tab.getSheetId() === TRANSFER_SHEET_ID);
    if (!sheet) throw new Error('Не найдена вкладка «Из Bar Manager».');

    const existingCount = sheet.getLastRow() - 1;
    const existingRange = existingCount > 0 ? sheet.getRange(2, 1, existingCount, TRANSFER_COLUMNS) : null;
    const existingValues = existingRange ? existingRange.getValues() : [];
    const existingFormulas = existingRange ? existingRange.getFormulas() : [];
    const preserved = new Set();
    const transferId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

    existingValues.forEach((values, index) => {
      const hasFormula = existingFormulas[index].some(Boolean);
      const hasValues = values.some(value => value !== '');
      const managed = transferId.test(String(values[TRANSFER_COLUMNS - 1]));
      if (hasFormula || (hasValues && !managed)) preserved.add(index);
    });

    const rowCount = Math.max(rows.length + preserved.size, existingCount);
    if (!rowCount) return;

    // Insert within the existing status-format range so Google Sheets extends it.
    if (sheet.getMaxRows() < rowCount + 2) {
      sheet.insertRowsBefore(sheet.getMaxRows(), rowCount + 2 - sheet.getMaxRows());
    }

    let sourceIndex = 0;
    let start = 0;
    while (start < rowCount) {
      if (preserved.has(start)) {
        start++;
        continue;
      }

      const block = [];
      while (start + block.length < rowCount && !preserved.has(start + block.length)) {
        block.push(rows[sourceIndex++] ?? Array(TRANSFER_COLUMNS).fill(''));
      }
      sheet.getRange(start + 2, 1, block.length, TRANSFER_COLUMNS).setValues(block);
      start += block.length;
    }
    syncDecemberTransferMatrix(spreadsheet.getSheets().find(tab => tab.getSheetId() === 72009819), items);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function transferSheetText(value) {
  return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value;
}

function syncDecemberTransferMatrix(sheet, items) {
  if (!sheet) throw new Error('Не найдена вкладка «Перемещения».');
  const aliases = { Север: 'Озерки', Остров: 'Васька' };
  const location = name => aliases[String(name).trim()] || String(name).trim();
  const product = value => String(value).normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]/g, '');
  const day = value => {
    if (value instanceof Date) return Utilities.formatDate(value, 'Europe/Moscow', 'yyyy-MM-dd');
    const text = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const match = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4}))?\.?$/.exec(text);
    if (!match) return '';
    const year = match[3] ? (match[3].length === 2 ? '20' + match[3] : match[3]) : '2026';
    return year + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0');
  };

  let values, formulas, notes;
  function refresh() {
    const grid = sheet.getRange(1, 1, sheet.getLastRow(), 22);
    values = grid.getValues();
    formulas = grid.getFormulas();
    notes = grid.getNotes();
  }

  refresh();
  if (values[0]?.[1] !== 'Отправитель' || values[0]?.[3] !== 'Наименование') {
    throw new Error('Изменилась шапка листа «Перемещения».');
  }
  const recipients = new Map();
  for (let column = 6; column < 22; column += 2) {
    const name = location(values[1]?.[column] ?? '');
    if (name) recipients.set(name, column);
  }

  for (const item of items) {
    const transfer = item.transfer;
    const sentDay = day(new Date(transfer.sent_at));
    const sender = location(transfer.sender.name);
    const recipient = location(transfer.recipient.name);
    if (!sentDay.startsWith('2026-12-') || sender === 'Хэппи' || recipient === 'Хэппи') continue;

    const column = recipients.get(recipient);
    const start = values.findIndex((row, index) => index >= 2 && location(row[1]) === sender);
    if (column === undefined || start < 0 || !item.id) throw new Error('Не найдена строка маршрута ' + sender + ' → ' + recipient);
    const next = values.findIndex((row, index) => index > start && String(row[1]).trim() !== '');
    const end = next < 0 ? values.length : next;
    const tag = 'BarManager item: ' + item.id;

    let row = notes.findIndex((cells, index) => index >= start && index < end && cells[column].split('\n').includes(tag));
    if (row < 0) {
      const match = values.flatMap((cells, index) => index >= start && index < end
        && !notes[index][column].includes('BarManager item:')
        && cells[column] !== '' && !formulas[index][column] && !formulas[index][column + 1]
        && Number(String(cells[column]).replace(',', '.')) === Number(item.sent_quantity)
        && product(cells[3]) === product(item.product.name) && day(cells[2]) === sentDay ? [index] : []);
      if (match.length > 1) throw new Error('Несколько строк совпали с перемещением ' + transfer.id);
      row = match[0] ?? -1;
    }

    if (row < 0) {
      row = values.findIndex((cells, index) => index >= start && index < end
        && cells.slice(2, 22).every(value => value === '')
        && formulas[index].slice(2, 22).every(value => value === ''));
      if (row < 0) {
        row = end - 1;
        sheet.insertRowsBefore(row + 1, 1);
        sheet.getRange(row + 2, 3, 1, 20).copyTo(sheet.getRange(row + 1, 3, 1, 20), { formatOnly: true });
        refresh();
      }

      const serial = (Date.parse(sentDay + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000;
      sheet.getRange(row + 1, 3, 1, 3).setValues([[
        serial, transferSheetText(item.product.name), transferSheetText(item.product.unit),
      ]]);
    }

    if (formulas[row][column] || formulas[row][column + 1]) {
      throw new Error('Формула в связанной ячейке перемещения ' + transfer.id);
    }
    const originalNote = notes[row][column];
    const note = originalNote.split('\n').includes(tag) ? originalNote : [originalNote, tag].filter(Boolean).join('\n');
    const accepted = transfer.status === 'completed';
    const sentCell = sheet.getRange(row + 1, column + 1);
    sentCell.setValue(Number(item.sent_quantity)).setNote(note);
    const receiptCell = sheet.getRange(row + 1, column + 2);
    receiptCell.setValue(accepted ? 'Принято' : '').setBackground(accepted ? '#d4efdb' : '#ffffff');

    values[row][2] = values[row][2] || sentDay;
    values[row][3] = values[row][3] || item.product.name;
    values[row][column] = Number(item.sent_quantity);
    notes[row][column] = note;
  }
}
