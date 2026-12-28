const TRANSFER_RESERVE_SPREADSHEET = '16np_sQymcag7f5MepimuLeUjKidn3qrk2SB8GNwle2o';
const TRANSFER_RESERVE_TAB = 72009819;
const TRANSFER_RESERVE_SIZE = 3;

function installTransferRowReserve() {
  const triggers = ScriptApp.getProjectTriggers();
  if (!triggers.some(trigger => trigger.getHandlerFunction() === 'onTransferReserveEdit')) {
    ScriptApp.newTrigger('onTransferReserveEdit').forSpreadsheet(TRANSFER_RESERVE_SPREADSHEET).onEdit().create();
  }
  if (!triggers.some(trigger => trigger.getHandlerFunction() === 'maintainTransferRowReserve')) {
    ScriptApp.newTrigger('maintainTransferRowReserve').timeBased().everyMinutes(5).create();
  }
  maintainTransferRowReserve();
}

function onTransferReserveEdit(event) {
  const range = event.range;
  if (range.getSheet().getSheetId() === TRANSFER_RESERVE_TAB &&
      range.getLastRow() >= 3 && range.getColumn() <= 22 && range.getLastColumn() >= 3) {
    maintainTransferRowReserve();
  }
}

function copyTransferEntryRow(sheet, sourceRow, targetRow) {
  const source = sheet.getRange(sourceRow, 3, 1, 20);
  const target = sheet.getRange(targetRow, 3, 1, 20);
  const merges = [...source.getMergedRanges(), ...target.getMergedRanges()];
  let first = 3;
  for (let column = 3; column <= 23; column++) {
    if (column !== 23 && !merges.some(range => column >= range.getColumn() && column <= range.getLastColumn())) continue;
    if (column > first) {
      const from = sheet.getRange(sourceRow, first, 1, column - first);
      const to = sheet.getRange(targetRow, first, 1, column - first);
      from.copyTo(to, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      from.copyTo(to, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    }
    first = column + 1;
  }
}

function maintainTransferRowReserve() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;

  try {
    const sheet = SpreadsheetApp.openById(TRANSFER_RESERVE_SPREADSHEET)
      .getSheets().find(tab => tab.getSheetId() === TRANSFER_RESERVE_TAB);
    if (!sheet) throw new Error('Вкладка перемещений не найдена');

    const lastRow = sheet.getLastRow();
    if (lastRow < 3) return;
    const input = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
    const values = input.getValues();
    if (values[0][1] !== 'Отправитель' || values[0][3] !== 'Наименование') {
      throw new Error('Изменилась шапка листа перемещений');
    }

    const formulas = input.getFormulas();
    const notes = input.getNotes();
    const blocks = values.flatMap((row, index) => index >= 2 && String(row[1]).trim() ? [index + 1] : []);
    const senderRanges = sheet.getRange(3, 2, sheet.getMaxRows() - 2, 1).getMergedRanges();

    // Work upward so inserted rows never shift a block that still needs checking.
    for (let index = blocks.length - 1; index >= 0; index--) {
      const start = blocks[index];
      const senderRange = senderRanges.find(range => range.getRow() === start && range.getColumn() === 2);
      const end = blocks[index + 1] ? blocks[index + 1] - 1 : Math.max(lastRow, senderRange?.getLastRow() ?? start);
      const blank = [];

      for (let row = start; row <= end; row++) {
        const hasValues = values[row - 1].some((value, column) => column !== 1 && value !== '');
        const hasNotes = notes[row - 1].some((note, column) => note &&
          (column !== 3 || note !== 'Сначала укажите дату отправки в столбце C, затем выберите наименование товара.'));
        if (!hasValues && !formulas[row - 1].some(Boolean) && !hasNotes) {
          blank.push(row);
        }
      }

      const extra = TRANSFER_RESERVE_SIZE - blank.length;
      if (extra < 0) {
        // Keep the sender label and the bottom border of the block.
        const removable = blank.filter(row => row !== start && row !== end);
        for (const row of removable.slice(0, -extra).reverse()) sheet.deleteRow(row);
        continue;
      }
      if (extra === 0) continue;
      if (end === start) throw new Error('Слишком короткий блок отправителя: ' + values[start - 1][1]);

      const templateRow = blank[blank.length - 1] ?? end;
      sheet.insertRowsBefore(end, extra);
      const sourceRow = templateRow < end ? templateRow : templateRow + extra;
      for (let row = end; row < end + extra; row++) copyTransferEntryRow(sheet, sourceRow, row);
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}
