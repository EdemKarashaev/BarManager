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

    importWorkingTransfers(url, token);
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

    const rowCount = Math.max(rows.length, sheet.getLastRow() - 1);
    if (!rowCount) return;

    // Insert within the existing status-format range so Google Sheets extends it.
    if (sheet.getMaxRows() < rowCount + 2) {
      sheet.insertRowsBefore(sheet.getMaxRows(), rowCount + 2 - sheet.getMaxRows());
    }
    while (rows.length < rowCount) rows.push(Array(TRANSFER_COLUMNS).fill(''));

    sheet.getRange(2, 1, rowCount, TRANSFER_COLUMNS).setValues(rows);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function transferSheetText(value) {
  return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value;
}

function importWorkingTransfers(url, token) {
  const sheet = SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID).getSheets().find(s => s.getSheetId() === 72009819);
  if (!sheet) throw new Error('Рабочая вкладка не найдена');
  const range = sheet.getRange(1,1,sheet.getLastRow(),20);
  const values = range.getValues(), colors = range.getBackgrounds(), notes = range.getNotes();
  const jobs = [];
  let sender = '';
  const seenKeys = new Set();
  for (let i=2;i<values.length;i++) {
    const row=values[i];
    if(row[1]) sender=String(row[1]).trim();
    if(!sender || sender==='Хэппи' || !row[3]) continue;
    for(let j=6;j<20;j+=2) {
      if(row[j]==='' || row[j]==null) { if(row[j+1]!=='' && row[j+1]!=null) console.warn('Нет отправленного количества: '+sheet.getRange(i+1,j+1).getA1Notation()); continue; }
      const recipient=String(values[1][j]).trim();
      if(!recipient || recipient==='Хэппи') continue;
      const cell=sheet.getRange(i+1,j+1);
      const quantity=Number(String(row[j]).replace(',','.'));
      if(!Number.isFinite(quantity)||quantity<=0) continue;
      if(!(row[2] instanceof Date) || isNaN(row[2].getTime())) { console.warn('Некорректная дата: '+cell.getA1Notation()); continue; }
      const note=notes[i][j]||'';
      const match=note.match(/BM_SYNC:([a-f0-9-]{36})/);
      const key=match?match[1]:Utilities.getUuid();
      if(seenKeys.has(key)) { console.warn('Повтор UUID: '+cell.getA1Notation()); continue; }
      seenKeys.add(key);
      if(!match) cell.setNote(note+(note?'\n':'')+'BM_SYNC:'+key);
      const green = [colors[i][j],colors[i][j+1]].some(isTransferGreen);
      const received=row[j+1]===''?null:Number(String(row[j+1]).replace(',','.'));
      jobs.push({cell, original:row[j], key, data:{key,sender,recipient,date:Utilities.formatDate(row[2],'Europe/Moscow','yyyy-MM-dd'),product:String(row[3]).trim(),quantity,comment:String(row[5]||''),accepted:green,received:Number.isFinite(received)?received:null}});
    }
  }
  SpreadsheetApp.flush();
  for(let offset=0;offset<jobs.length;offset+=100) {
    const batch=jobs.slice(offset,offset+100);
    const response=UrlFetchApp.fetch(url,{method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+token},payload:JSON.stringify({rows:batch.map(x=>x.data)}),muteHttpExceptions:true,followRedirects:false});
    if(response.getResponseCode()!==200) throw new Error('Импорт HTTP '+response.getResponseCode());
    const results=JSON.parse(response.getContentText());
    for(const job of batch) {
      const result=results.find(x=>x.key===job.key);
      if(!result||!result.ok){console.warn('Ошибка импорта '+job.cell.getA1Notation());continue;}
      if(job.cell.getValue()!==job.original || !job.cell.getNote().includes('BM_SYNC:'+job.key)) continue;
      const state=result.result;
      const receivedCell=job.cell.offset(0,1);
      if(state.received!=null) receivedCell.setValue(state.agreed??state.received);
      if(state.status==='completed') {job.cell.setBackground('#b7e1cd');receivedCell.setBackground('#b7e1cd');}
      else if(['pending_sender','disputed'].includes(state.status)) {job.cell.setBackground('#fff2cc');receivedCell.setBackground('#fff2cc');}
    }
  }
}
function isTransferGreen(color) {
  const m=/^#([0-9a-f]{6})$/i.exec(color);
  if(!m)return false;
  const n=parseInt(m[1],16),r=n>>16,g=(n>>8)&255,b=n&255;
  return g>r+15 && g>b+8;
}
