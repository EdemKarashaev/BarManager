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

    const rows = JSON.parse(response.getContentText()).map(item => {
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
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function transferSheetText(value) {
  return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value;
}
