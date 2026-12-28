const TRANSFER_SPREADSHEET_ID = '16np_sQymcag7f5MepimuLeUjKidn3qrk2SB8GNwle2o';
const TRANSFER_SHEET_ID = 1936020411;
const TRANSFER_COLUMNS = 9;
const TRANSFER_RECEIPT_STATUS = {
  accepted: 'Принято',
  pending: 'Ожидает приёмки',
  discrepancy: 'Расхождение приёмки',
};
const TRANSFER_STATUSES = {
  pending_receipt: 'Ожидает приёмки',
  pending_sender: 'Есть расхождение',
  disputed: 'Есть расхождение',
  completed: 'Принято',
  cancelled: 'Отменено',
};

function installInventoryTransferSync() {
  syncInventoryTransfers();
  const formatTrigger = ScriptApp.getProjectTriggers().some(trigger =>
    trigger.getHandlerFunction() === 'warnInvalidTransferReceiptColor');
  if (!formatTrigger) {
    ScriptApp.newTrigger('warnInvalidTransferReceiptColor')
      .forSpreadsheet(TRANSFER_SPREADSHEET_ID).onChange().create();
  }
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

    const spreadsheet = SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID);
    const matrix = spreadsheet.getSheets().find(tab => tab.getSheetId() === 72009819);
    if (!matrix) throw new Error('Не найдена вкладка «Перемещения».');
    const receiptToken = settings.getProperty('TRANSFER_SHEETS_RECEIPT_TOKEN');
    if (processTransferCloseJob(spreadsheet, matrix, url, token, receiptToken)) return;
    let items = transferExportRequest(url, token);
    if (receiptToken) {
      const marks = collectTransferReceiptMarks(matrix, items);
      if (marks.length) {
        const result = transferExportRequest(url, receiptToken, marks);
        if (result.confirmed) items = transferExportRequest(url, token);
      }
    }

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
    if (!rowCount) { syncDecemberTransferMatrix(matrix, items); if (settings.getProperty('TRANSFER_CLOSE_ENABLED') === 'true') maintainTransferRowReserveLocked(matrix); SpreadsheetApp.flush(); return; }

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
    syncDecemberTransferMatrix(matrix, items);
    if (settings.getProperty('TRANSFER_CLOSE_ENABLED') === 'true') maintainTransferRowReserveLocked(matrix);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function transferSheetText(value) {
  return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value;
}

function transferProductKey(value) {
  const key = String(value).normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]/g, '');
  return key === 'соквассортиментерозлив' ? 'соквассортименте' : key;
}

function syncDecemberTransferMatrix(sheet, items) {
  if (!sheet) throw new Error('Не найдена вкладка «Перемещения».');
  const aliases = { Север: 'Озерки', Остров: 'Васька' };
  const location = name => aliases[String(name).trim()] || String(name).trim();
  const product = transferProductKey;
  const activePeriod = readTransferActivePeriod();
  const currentMonth = Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM');
  const [currentYear, currentMonthNumber] = currentMonth.split('-').map(Number);
  const daysInCurrentMonth = new Date(Date.UTC(currentYear, currentMonthNumber, 0)).getUTCDate();
  const day = value => {
    if (value instanceof Date) return Utilities.formatDate(value, 'Europe/Moscow', 'yyyy-MM-dd');
    const text = String(value).trim();
    if (/^\d{1,2}$/.test(text)) {
      const dayNumber = Number(text);
      return dayNumber >= 1 && dayNumber <= daysInCurrentMonth
        ? currentMonth + '-' + text.padStart(2, '0')
        : '';
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const match = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4}))?\.?$/.exec(text);
    if (!match) return '';
    const year = match[3] ? (match[3].length === 2 ? '20' + match[3] : match[3]) : '2026';
    return year + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0');
  };

  let values, formulas, notes;
  function refresh() {
    const merges = sheet.getRange(3, 2, sheet.getMaxRows() - 2, 1).getMergedRanges();
    const grid = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), ...merges.map(m => m.getLastRow())), 22);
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

  const receiptValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(Object.values(TRANSFER_RECEIPT_STATUS), true)
    .setAllowInvalid(false)
    .build();

  for (const item of items) {
    const transfer = item.transfer;
    const sentDay = day(new Date(transfer.sent_at));
    const sender = location(transfer.sender.name);
    const recipient = location(transfer.recipient.name);
    if (!transferInActivePeriod(sentDay, transfer.status, activePeriod) || sender === 'Хэппи' || recipient === 'Хэппи') continue;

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
        && formulas[index].slice(2, 22).every(value => value === '')
        && transferReserveBlank(cells, formulas[index], notes[index]));
      if (row < 0) {
        row = end - 1;
        sheet.insertRowsBefore(row + 1, 1);
        copyTransferEntryRow(sheet, row + 2, row + 1);
        refresh();
      }

      const entry = sheet.getRange(row + 1, 3, 1, 3);
      const sentDate = Utilities.parseDate(sentDay, 'Europe/Moscow', 'yyyy-MM-dd');
      try {
        entry.setValues([[sentDate, transferSheetText(item.product.name), transferSheetText(item.product.unit)]]);
        sheet.getRange(row + 1, 3).setNumberFormat('dd.MM.yyyy');
        SpreadsheetApp.flush();
      } catch (error) {
        // Do not leave a date-only row after a failed write.
        const current = entry.getValues()[0];
        const qtyRange = sheet.getRange(row + 1, 6, 1, 17);
        if (current[0] instanceof Date && current[0].getTime() === sentDate.getTime() &&
            current[1] === '' && current[2] === '' &&
            qtyRange.getValues()[0].every(v => v === '') &&
            qtyRange.getNotes()[0].every(n => !n) &&
            qtyRange.getFormulas()[0].every(f => !f)) {
          sheet.getRange(row + 1, 3).clearContent();
        }
        throw error;
      }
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
    receiptCell.setDataValidation(receiptValidation);
    const status = TRANSFER_RECEIPT_STATUS;
    if (accepted || transfer.status === 'pending_sender' || transfer.status === 'disputed') {
      receiptCell.setValue(accepted ? status.accepted : status.discrepancy)
        .setBackground(accepted ? '#d4efdb' : '#ffffff');
      const existingNote = notes[row][column + 1];
      const received = item.received_quantity;
      if (received !== null && Number(received) !== Number(item.sent_quantity)) {
        const lines = existingNote.split('\n').filter(line => line && !/^\s*Факт\s*:/i.test(line));
        receiptCell.setNote([...lines, 'Факт: ' + String(received).replace('.', ',')].join('\n'));
      }
    } else if (transfer.status === 'pending_receipt') {
      if (values[row][column + 1] === '' && transferReceiptFill(receiptCell.getBackground()) === 'blank') {
        receiptCell.setValue(status.pending);
      }
    } else {
      receiptCell.clearDataValidations().setValue(TRANSFER_STATUSES[transfer.status] ?? transfer.status).setBackground('#ffffff');
    }

    values[row][2] = values[row][2] || sentDay;
    values[row][3] = values[row][3] || item.product.name;
    values[row][column] = Number(item.sent_quantity);
    notes[row][column] = note;
  }
}

function transferExportRequest(url, token, marks) {
  const options = {
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true,
    followRedirects: false,
  };
  if (marks) {
    options.method = 'post';
    options.contentType = 'application/json';
    options.payload = JSON.stringify(marks);
  }
  const response = UrlFetchApp.fetch(url, options);
  if (response.getResponseCode() !== 200) {
    throw new Error('Ошибка синхронизации перемещений, HTTP ' + response.getResponseCode());
  }
  return JSON.parse(response.getContentText());
}

function transferReceiptFill(color, status) {
  if ((status === TRANSFER_RECEIPT_STATUS.pending && color === '#fff2b3') ||
      (status === TRANSFER_RECEIPT_STATUS.discrepancy && color === '#f7c7c7')) return 'blank';
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
  if (!hex) return 'other';
  const [red, green, blue] = hex.slice(1).map(part => parseInt(part, 16));
  if (red === 255 && green === 255 && blue === 255) return 'blank';
  return green >= 150 && green - red >= 12 && green - blue >= 12 ? 'green' : 'other';
}

function transferReceiptCells(sheet) {
  if (!sheet || sheet.getLastRow() <= 2) return [];
  const range = sheet.getRange(1, 1, sheet.getLastRow(), 22);
  const values = range.getValues();
  const notes = range.getNotes();
  const colors = range.getBackgrounds();
  const cells = [];
  let sender = '';
  for (let row = 2; row < values.length; row++) {
    sender = String(values[row][1]).trim() || sender;
    for (let column = 6; column < 22; column += 2) {
      const match = /(?:^|\n)BarManager item: ([a-f0-9-]{36})(?:$|\n)/i.exec(notes[row][column]);
      if (match) cells.push({
        itemId: match[1],
        fill: transferReceiptFill(colors[row][column + 1], values[row][column + 1]),
        sender,
        recipient: String(values[1][column]).trim(),
        product: values[row][3],
        sent: values[row][column],
        received: values[row][column + 1],
        receiptNote: notes[row][column + 1],
      });
    }
  }
  return cells;
}

function collectTransferReceiptMarks(sheet, items) {
  const pending = new Map(items.filter(item => item.transfer.status === 'pending_receipt').map(item => [item.id, item]));
  const cells = transferReceiptCells(sheet);
  const counts = new Map();
  cells.forEach(cell => counts.set(cell.itemId, (counts.get(cell.itemId) || 0) + 1));
  const aliases = { Север: 'Озерки', Остров: 'Васька' };
  const clean = transferProductKey;
  return cells.flatMap(cell => {
    const item = pending.get(cell.itemId);
    if (!item || counts.get(cell.itemId) !== 1) return [];
    if ((aliases[cell.sender] || cell.sender) !== item.transfer.sender.name ||
        (aliases[cell.recipient] || cell.recipient) !== item.transfer.recipient.name ||
        clean(cell.product) !== clean(item.product.name) ||
        Number(cell.sent) !== Number(item.sent_quantity) || cell.recipient === 'Хэппи') return [];

    const status = TRANSFER_RECEIPT_STATUS;
    if (cell.received !== status.accepted && cell.received !== status.discrepancy && cell.fill !== 'green') return [];

    const fact = cell.receiptNote.split('\n').map(line => /^\s*Факт\s*:\s*(.*?)\s*$/i.exec(line)).filter(Boolean);
    const quantity = cell.received === status.discrepancy
      ? (fact.length === 1 ? fact[0][1] : '')
      : (cell.received === status.accepted || cell.received === status.pending || cell.received === '' ? String(cell.sent) : String(cell.received).trim());
    const received = /^\d+(?:[.,]\d{1,3})?$/.test(quantity) ? Number(quantity.replace(',', '.')) : NaN;
    if (cell.received === status.discrepancy && received === Number(cell.sent)) return [];
    if (!Number.isFinite(received) || received < 0 || received > 99999999999) return [];
    return [{ item_id: cell.itemId, sent_quantity: Number(cell.sent), received_quantity: received }];
  });
}

function warnInvalidTransferReceiptColor(event) {
  if (!event || event.changeType !== 'FORMAT') return;
  const sheet = event.source.getActiveSheet();
  if (!sheet || sheet.getSheetId() !== 72009819) return;
  if (transferReceiptCells(sheet).some(cell => cell.fill === 'other')) {
    event.source.toast('Выберите статус «Принято» в списке. Из цветов приёмку подтверждает только зелёный.', 'Проверьте цвет приёмки', 8);
  }
}

function previewTransferRefresh(matrix, items, period) {
  const known = new Map(
    items.map(item => [item.id, item])
  );

  const range = matrix.getRange(
    1, 1, matrix.getLastRow(), 22
  );

  const values = range.getValues();
  const notes = range.getNotes();
  const formulas = range.getFormulas();

  const result = {
    archived: [],
    retained: [],
    manual: [],
    empty: []
  };

  for (let r = 2; r < values.length; r++) {
    const row = values[r];

    const occupied = row.slice(2).some(v => v !== '') ||
      formulas[r].slice(2).some(Boolean);

    if (!occupied) {
      result.empty.push(r + 1);
      continue;
    }

    const ids = [];
    let unsafe = formulas[r].some(Boolean);
    let linked = 0;

    for (let c = 6; c < 22; c += 2) {
      const tags = notes[r][c].split('\n').filter(
        line => line.startsWith('BarManager item: ')
      );

      const occupied = row[c] !== '' ||
        row[c + 1] !== '' || tags.length > 0;

      if (!occupied) continue;

      if (tags.length !== 1 || row[c] === '') {
        unsafe = true;
        continue;
      }

      const id = tags[0].slice('BarManager item: '.length);
      const item = known.get(id);

      if (!item ||
          Number(row[c]) !== Number(item.sent_quantity)) {
        unsafe = true;
        continue;
      }

      const clean = value => String(value)
        .normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
      const sheetUnit = clean(row[4]);
      const appUnit = clean(item.product.unit);

      if (clean(row[3]) !== clean(item.product.name) ||
          (sheetUnit !== '' && sheetUnit !== appUnit)) {
        unsafe = true;
        continue;
      }

      let senderRow = r;
      while (senderRow > 2 &&
             !String(values[senderRow][1]).trim()) {
        senderRow--;
      }

      const aliases = { Север: 'Озерки', Остров: 'Васька' };
      const location = value => {
        const name = String(value).trim();
        return aliases[name] || name;
      };

      if (location(values[senderRow][1]) !==
            location(item.transfer.sender.name) ||
          location(values[1][c]) !==
            location(item.transfer.recipient.name)) {
        unsafe = true;
        continue;
      }

      ids.push(id);
      linked++;
    }

    if (unsafe || !linked ||
        new Set(ids).size !== ids.length) {
      result.manual.push(r + 1);
      continue;
    }

    const unresolved = ids.some(id =>
      !['completed', 'cancelled'].includes(
        known.get(id).transfer.status
      )
    );

    const inPeriod = ids.some(id => {
      const date = Utilities.formatDate(
        new Date(known.get(id).transfer.sent_at),
        'Europe/Moscow',
        'yyyy-MM-dd'
      );

      return date >= period.start;
    });

    if (unresolved || inPeriod) {
      result.retained.push(r + 1);
    } else {
      result.archived.push(r + 1);
    }
  }

  return result;
}


// Проверка смены периода без изменения таблицы.
function testTransferPeriodRefresh() {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(1000)) {
    throw new Error('Синхронизация уже выполняется.');
  }

  try {
    const settings = PropertiesService.getScriptProperties();

    const url = settings.getProperty('TRANSFER_EXPORT_URL');
    const token = settings.getProperty('TRANSFER_SHEETS_TOKEN');

    if (!url || !token) {
      throw new Error('Не настроено подключение к серверу.');
    }

    const spreadsheet = SpreadsheetApp.openById(
      TRANSFER_SPREADSHEET_ID
    );

    const matrix = spreadsheet.getSheets().find(
      tab => tab.getSheetId() === 72009819
    );

    if (!matrix) {
      throw new Error('Лист перемещений не найден.');
    }

    const items = transferExportRequest(url, token);

    const period = {
      start: '2026-12-28',
      end: '2027-01-31'
    };

    const preview = previewTransferRefresh(
      matrix, items, period
    );

    console.log(JSON.stringify({
      period: period,
      archived: preview.archived.length,
      retained: preview.retained.length,
      manual: preview.manual.length,
      empty: preview.empty.length,
      rows: preview
    }, null, 2));

  } finally {
    lock.releaseLock();
  }
}
function diagnoseTransferRefresh() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    throw new Error('Синхронизация уже выполняется');
  }

  try {
    const settings = PropertiesService.getScriptProperties();
    const items = transferExportRequest(
      settings.getProperty('TRANSFER_EXPORT_URL'),
      settings.getProperty('TRANSFER_SHEETS_TOKEN')
    );

    const sheet = SpreadsheetApp
      .openById(TRANSFER_SPREADSHEET_ID)
      .getSheets()
      .find(s => s.getSheetId() === 72009819);

    const period = {
      start: '2026-12-28',
      end: '2027-01-31'
    };

    const preview = previewTransferRefresh(
      sheet, items, period
    );

    const range = sheet.getRange(
      1, 1, sheet.getLastRow(), 22
    );

    const values = range.getValues();
    const notes = range.getNotes();
    const formulas = range.getFormulas();
    const known = new Map(items.map(i => [i.id, i]));

    const report = [];
    let sender = '';

    for (let r = 2; r < values.length; r++) {
      sender = String(values[r][1]).trim() || sender;

      if (!preview.manual.includes(r + 1)) continue;

      const reasons = [];

      if (formulas[r].some(Boolean)) {
        reasons.push('Есть формулы');
      }

      for (let c = 6; c < 22; c += 2) {
        const qty = values[r][c];
        const receipt = values[r][c + 1];
        const recipient = values[1][c];

        if (qty === '' && receipt === '' &&
            !notes[r][c].includes('BarManager item:')) {
          continue;
        }

        const tags = notes[r][c].split('\n')
          .filter(n => n.startsWith('BarManager item: '));

        if (tags.length !== 1) {
          reasons.push(recipient + ': нет однозначной связи');
          continue;
        }

        const id = tags[0].slice('BarManager item: '.length);
        const item = known.get(id);

        if (!item) {
          reasons.push(recipient + ': отсутствует в выгрузке');
          continue;
        }

        if (Number(qty) !== Number(item.sent_quantity)) {
          reasons.push(recipient + ': отличается количество');
        }

        if (String(values[r][3]).trim().toLowerCase() !==
            String(item.product.name).trim().toLowerCase()) {
          reasons.push(recipient + ': отличается наименование');
        }

        if (String(values[r][4]).trim().toLowerCase() !==
            String(item.product.unit).trim().toLowerCase()) {
          reasons.push(recipient + ': отличается единица');
        }
      }

      report.push({
        row: r + 1,
        sender: sender,
        product: values[r][3],
        reasons: reasons.length ? reasons :
          ['Требуется дополнительная сверка']
      });
    }

    console.log(JSON.stringify(report, null, 2));

  } finally {
    lock.releaseLock();
  }
}
function diagnoseTransferUnits() {
  const settings = PropertiesService.getScriptProperties();

  const items = transferExportRequest(
    settings.getProperty('TRANSFER_EXPORT_URL'),
    settings.getProperty('TRANSFER_SHEETS_TOKEN')
  );

  const known = new Map(items.map(i => [i.id, i]));

  const sheet = SpreadsheetApp
    .openById(TRANSFER_SPREADSHEET_ID)
    .getSheets()
    .find(s => s.getSheetId() === 72009819);

  const range = sheet.getRange(
    1, 1, sheet.getLastRow(), 22
  );

  const values = range.getValues();
  const notes = range.getNotes();

  const differences = new Set();
  const products = new Set();

  for (let r = 2; r < values.length; r++) {
    for (let c = 6; c < 22; c += 2) {
      const match = /BarManager item: ([a-f0-9-]{36})/i
        .exec(notes[r][c]);

      if (!match) continue;

      const item = known.get(match[1]);
      if (!item) continue;

      const sheetUnit = String(values[r][4]).trim();
      const appUnit = String(item.product.unit).trim();

      if (sheetUnit.toLowerCase() !== appUnit.toLowerCase()) {
        differences.add(
          JSON.stringify([sheetUnit, appUnit])
        );
      }

      const sheetName = String(values[r][3]).trim();
      const appName = String(item.product.name).trim();

      if (sheetName.toLowerCase() !== appName.toLowerCase()) {
        products.add(
          JSON.stringify([sheetName, appName])
        );
      }
    }
  }

  console.log(JSON.stringify({
    units: [...differences].map(v => JSON.parse(v)),
    products: [...products].map(v => JSON.parse(v))
  }, null, 2));
}

// Test only: copies the matrix, never changes the active tab or period settings.
function testTransferRefreshOnCopy() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('Синхронизация уже выполняется.');
  try {
    const settings = PropertiesService.getScriptProperties();
    const book = SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID);
    const matrix = book.getSheets().find(s => s.getSheetId() === 72009819);
    if (!matrix) throw new Error('Лист перемещений не найден');
    const items = transferExportRequest(settings.getProperty('TRANSFER_EXPORT_URL'), settings.getProperty('TRANSFER_SHEETS_TOKEN'));
    const period = validateTransferPeriod({start:'2026-12-28', end:'2027-01-31'});
    const selection = items.filter(i => transferInActivePeriod(Utilities.formatDate(new Date(i.transfer.sent_at), 'Europe/Moscow', 'yyyy-MM-dd'), i.transfer.status, period));
    console.log(JSON.stringify({stage:'period-selection',period,selected:selection.length,carriedUnresolved:selection.filter(i=>!['completed','cancelled'].includes(i.transfer.status) && Utilities.formatDate(new Date(i.transfer.sent_at),'Europe/Moscow','yyyy-MM-dd') < period.start).length}));
    const preview = previewTransferRefresh(matrix, items, period);
    const name = 'ТЕСТ_' + Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyyMMdd_HHmmss');
    const copy = matrix.copyTo(book).setName(name);
    console.log('Создана тестовая копия: '+name);
    const known = new Map(items.map(i => [i.id,i]));
    const grid = copy.getRange(1,1,copy.getLastRow(),copy.getLastColumn());
    const v=grid.getValues(), n=grid.getNotes(), f=grid.getFormulas();
    const counts = new Map();
    n.forEach(row=>row.forEach(note=>note.split('\n').filter(x=>x.startsWith('BarManager item: ')).forEach(x=>counts.set(x.slice(17),(counts.get(x.slice(17))||0)+1))));
    const cleared=[], protectedRows=[], protectedDetails=[];
    for (const r of preview.archived) {
      const row=v[r-1], notes=n[r-1];
      const ids=notes.slice(6,22).filter((_,i)=>i%2===0).flatMap(x=>x.split('\n').filter(t=>t.startsWith('BarManager item: ')).map(t=>t.slice(17)));
      const date=row[2] instanceof Date ? Utilities.formatDate(row[2],'Europe/Moscow','yyyy-MM-dd') : String(row[2]).trim();
      const safe=ids.length>0 && ids.every(id=>{const i=known.get(id);return i && counts.get(id)===1 && i.transfer.status==='completed' && date===Utilities.formatDate(new Date(i.transfer.sent_at),'Europe/Moscow','yyyy-MM-dd') && date<period.start;});
      const reasons = [];
      if (!ids.length) reasons.push('Нет идентификаторов');
      for (const id of ids) {
        const item = known.get(id);
        if (!item) { reasons.push('Нет записи в выгрузке'); continue; }
        if (counts.get(id) !== 1) reasons.push('Повтор идентификатора: ' + counts.get(id));
        if (item.transfer.status !== 'completed') reasons.push('Статус: ' + item.transfer.status);
        const appDate = Utilities.formatDate(new Date(item.transfer.sent_at), 'Europe/Moscow', 'yyyy-MM-dd');
        if (date !== appDate) reasons.push('Дата таблицы: ' + date + '; дата базы: ' + appDate);
        if (appDate >= period.start) reasons.push('Дата не ранее начала периода');
      }
      if (f[r-1].some(Boolean)) reasons.push('Формула');
      if (row[0] !== '') reasons.push('Данные в A');
      // F is a comment; W and later are outside the transfer matrix.
      // Only skip empty self-transfer merges, never modify a merged cell.
      const merged = copy.getRange(r,3,1,20).getMergedRanges();
      const skip = new Set();
      let senderRow = r-1;
      while (senderRow > 2 && !String(v[senderRow][1]).trim()) senderRow--;
      const alias = x => ({'Север':'Озерки','Остров':'Васька'}[String(x).trim()] || String(x).trim());
      for (const m of merged) {
        const c = m.getColumn();
        if (c < 7 || c > 21 || c % 2 !== 1 || m.getNumColumns() !== 2 || alias(v[1][c-1]) !== alias(v[senderRow][1]) || m.getValues().some(a=>a.some(x=>x!=='')) || m.getNotes().some(a=>a.some(Boolean)) || m.getFormulas().some(a=>a.some(Boolean))) {
          reasons.push('Непроверенное объединение: '+m.getA1Notation());
        } else {skip.add(c);skip.add(c+1);}
      }
      for (let c=6;c<22;c+=2) {
        if (row[c] !== '' && String(row[c+1]).trim() !== TRANSFER_RECEIPT_STATUS.accepted) reasons.push('Не подтверждено в таблице: '+(c+1));
      }
      if (!safe || reasons.length) {protectedRows.push(r);protectedDetails.push({row:r,product:row[3],reasons:[...new Set(reasons)]});continue;}

      for (let c=3;c<=22;c++) {
        if (skip.has(c)) continue;
        const cell=copy.getRange(r,c);
        cell.clearContent().clearNote();
        if (c>=8 && c%2===0) cell.setBackground('#ffffff');
      }
      cleared.push(r);
    }
    console.log('Очистка тестовой копии завершена: '+cleared.length);
    // Rename only the headers on the test copy.
    for (let c=7;c<=21;c+=2) {
      const cell=copy.getRange(2,c);
      const old=String(cell.getValue()).trim();
      if(old==='Север') cell.setValue('Озерки');
      if(old==='Остров') cell.setValue('Васька');
    }
    SpreadsheetApp.flush();
    const reserveBefore = transferReservePlan(copy).map(b=>({sender:b.sender,blank:b.blank.length}));
    // Only on the new test copy: remove verified empty interior rows.
    for (const block of transferReservePlan(copy).reverse()) {
      const excess = Math.max(0, block.blank.length - 3);
      const removable = block.blank.filter(r=>r>5 && r!==block.start && r!==block.end);
      for (const r of removable.slice(0,excess).reverse()) {
        const range = copy.getRange(r,1,1,copy.getLastColumn());
        if (transferReserveBlank(range.getValues()[0],range.getFormulas()[0],range.getNotes()[0])) copy.deleteRow(r);
      }
    }
    SpreadsheetApp.flush();
    console.log(JSON.stringify({testSheet:name,period,cleared:cleared.length,protectedCandidates:protectedRows,protectedDetails:protectedDetails,reserveBefore:reserveBefore,retained:preview.retained.length,manual:preview.manual.length,reserve:transferReservePlan(copy).map(b=>({sender:b.sender,blank:b.blank.length}))},null,2));
  } finally {lock.releaseLock();}
}

// Period settings are read only. No production period is activated by these tests.
function validateTransferPeriod(period) {
  const valid = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0,10) === value;
  };
  if (!period || !valid(period.start) || !valid(period.end) || period.start > period.end) throw new Error('Некорректный период перемещений');
  return period;
}
function readTransferActivePeriod() {
  const p = PropertiesService.getScriptProperties();
  const start = p.getProperty('TRANSFER_PERIOD_START');
  const end = p.getProperty('TRANSFER_PERIOD_END');
  if (!start && !end) return null;
  return validateTransferPeriod({start,end});
}
function transferInActivePeriod(day, status, period) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  // Preserve the old production behaviour until a period is explicitly activated.
  if (!period) return day.startsWith('2026-12-');
  if (PropertiesService.getScriptProperties().getProperty('TRANSFER_CLOSE_ENABLED') === 'true') return status !== 'draft';
  return status !== 'draft' && ((day >= period.start && day <= period.end) || !['completed','cancelled'].includes(status));
}
function testTransferPeriodRules() {
  const period = validateTransferPeriod({start:'2026-12-28',end:'2027-01-31'});
  const cases = [
    ['2026-12-27','completed',false],['2026-12-27','pending_receipt',true],
    ['2026-11-30','pending_sender',true],['2026-12-01','disputed',true],
    ['2026-12-28','completed',true],['2027-01-31','completed',true],
    ['2027-02-01','completed',false],['2026-12-27','cancelled',false]
  ];
  for (const [day,status,expected] of cases) if (transferInActivePeriod(day,status,period)!==expected) throw new Error('Ошибка правила: '+day+' '+status);
  console.log(JSON.stringify({passed:cases.length,activePeriod:readTransferActivePeriod(),testPeriod:period},null,2));
}

// V5: non-destructive test of the native Excel export.
function exportTransferMatrixXlsx() {
  const source = SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID);
  const matrix = source.getSheets().find(s => s.getSheetId() === 72009819);
  if (!matrix) throw new Error('Вкладка перемещений не найдена');
  const temp = SpreadsheetApp.create('BarManager_export_' + Utilities.getUuid());
  try {
    temp.setSpreadsheetTimeZone(source.getSpreadsheetTimeZone());
    temp.setSpreadsheetLocale(source.getSpreadsheetLocale());
    const initial = temp.getSheets()[0];
    const copied = matrix.copyTo(temp);
    temp.deleteSheet(initial);
    copied.setName(matrix.getName());
    SpreadsheetApp.flush();
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(temp.getId()) + '/export?mimeType=' + encodeURIComponent(mime);
    const response = UrlFetchApp.fetch(url, {headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
    if (response.getResponseCode() !== 200) throw new Error('Excel export HTTP '+response.getResponseCode()+': '+response.getContentText().slice(0,500));
    const blob = response.getBlob();
    const bytes = blob.getBytes();
    if (bytes.length < 4 || bytes[0] !== 80 || bytes[1] !== 75) throw new Error('Ответ не является XLSX');
    return blob.setContentType(mime).setName('Перемещения_'+Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd_HHmmss')+'.xlsx');
  } finally {
    DriveApp.getFileById(temp.getId()).setTrashed(true);
  }
}
function testTransferNativeExport() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Синхронизация занята, повторите позже');
  try {
    const blob = exportTransferMatrixXlsx();
    const file = DriveApp.createFile(blob);
    console.log(JSON.stringify({filename:file.getName(),bytes:file.getSize(),url:file.getUrl(),productionChanged:false},null,2));
  } finally { lock.releaseLock(); }
}

// V6: prepare the exact XLSX bytes for the application, without a permanent Drive file.
function buildTransferDownloadPayload() {
  const blob = exportTransferMatrixXlsx();
  const bytes = blob.getBytes();
  const base64 = Utilities.base64Encode(bytes);
  if (base64.length > 20000000) throw new Error('Файл превышает лимит архива приложения');
  return {filename:blob.getName(), mime_type:blob.getContentType(), file_base64:base64, bytes:bytes.length};
}
function testTransferDownloadPayload() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Синхронизация занята, повторите позже');
  try {
    const payload = buildTransferDownloadPayload();
    const decoded = Utilities.base64Decode(payload.file_base64);
    if (decoded.length !== payload.bytes || decoded[0] !== 80 || decoded[1] !== 75) throw new Error('Ошибка проверки XLSX');
    const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, decoded).map(b => ('0'+(b & 255).toString(16)).slice(-2)).join('');
    console.log(JSON.stringify({filename:payload.filename,bytes:payload.bytes,base64Length:payload.file_base64.length,sha256:digest,permanentDriveFileCreated:false,productionChanged:false},null,2));
  } finally {lock.releaseLock();}
}
function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false;

  function respond(data) {
    return ContentService
      .createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  }

  try {
    const body = JSON.parse(e.postData.contents);
    const secret = PropertiesService
      .getScriptProperties()
      .getProperty('TRANSFER_DOWNLOAD_TOKEN');

    if (!secret || body.token !== secret) {
      return respond({ ok: false, error: 'Unauthorized' });
    }

    if (!['download-xlsx', 'sheet-revision'].includes(body.action)) {
      return respond({ ok: false, error: 'Unknown action' });
    }

    locked = lock.tryLock(10000);

    if (!locked) {
      return respond({
        ok: false,
        error: 'Синхронизация занята'
      });
    }

    const before = transferMatrixRevision();
    if (body.action === 'sheet-revision') return respond({ok:true, sheet_revision:before});
    const payload = buildTransferDownloadPayload();
    const after = transferMatrixRevision();
    if (before !== after) return respond({ok:false, error:'Таблица изменилась во время скачивания. Повторите.'});
    return respond({ok:true, ...payload, sheet_revision:after});

  } catch (error) {
    console.error(String(error));

    return respond({
      ok: false,
      error: 'Не удалось подготовить XLSX'
    });

  } finally {
    if (locked) lock.releaseLock();
  }
}
// Content fingerprint for a downloaded matrix. Read-only; no rows are changed.
function transferMatrixRevision() {
  const book = SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID);
  const sheet = book.getSheets().find(s => s.getSheetId() === 72009819);
  if (!sheet) throw new Error('Вкладка перемещений не найдена');
  const senderMerges = sheet.getRange(3, 2, sheet.getMaxRows() - 2, 1).getMergedRanges();
  const lastRow = Math.max(3, sheet.getLastRow(), ...senderMerges.map(r => r.getLastRow()));
  const lastCol = Math.max(22, sheet.getLastColumn());
  const range = sheet.getRange(1, 1, lastRow, lastCol);
  const state = {
    values: range.getValues(),
    formulas: range.getFormulas(),
    notes: range.getNotes(),
    backgrounds: range.getBackgrounds(),
    formats: range.getNumberFormats(),
    merges: range.getMergedRanges().map(r => r.getA1Notation()).sort(),
    size: [sheet.getMaxRows(), sheet.getMaxColumns(), lastRow, lastCol],
    period: readTransferActivePeriod()
  };
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(state), Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
function testTransferMatrixRevision() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Синхронизация занята');
  try {
    const before = transferMatrixRevision();
    const payload = buildTransferDownloadPayload();
    const after = transferMatrixRevision();
    if (before !== after) throw new Error('Таблица изменилась во время экспорта');
    console.log(JSON.stringify({ok:true,sheet_revision:after,bytes:payload.bytes,productionChanged:false}));
  } finally { lock.releaseLock(); }
}
