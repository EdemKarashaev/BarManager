// Bar Manager: add this file to the existing Apps Script project, not a second project.
// All destructive spreadsheet changes are a single atomic Sheets batchUpdate,
// after the exact exported XLSX and transfer rows have been committed to Supabase.
const TRANSFER_CLOSE_MARKER = 'bar_manager_transfer_close';
const TRANSFER_CLOSE_BUSY = 'TRANSFER_CLOSE_BUSY_JOB';
const TRANSFER_CLOSE_NOTE = 'Сначала укажите дату отправки в столбце C, затем выберите наименование товара.';
const transferCloseAlias = x => ({Север:'Озерки', Остров:'Васька'}[String(x).trim()] || String(x).trim());
const transferCloseKey = x => String(x).normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z0-9]/g,'');
const transferCloseProduct = x => {
  const key = transferCloseKey(x);
  return key === 'соквассортиментерозлив' ? 'соквассортименте' : key;
};
const transferCloseTag = /^BarManager item: ([a-f0-9-]{36})$/i;
const transferCloseClosed = s => ['completed','cancelled'].includes(s);

function transferCloseDay(value, oldStart) {
  if (value instanceof Date) return Utilities.formatDate(value,'Europe/Moscow','yyyy-MM-dd');
  if (typeof value === 'number' && value > 30000) return new Date(Date.UTC(1899,11,30) + Math.floor(value)*86400000).toISOString().slice(0,10);
  const x = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(x)) return x;
  const m = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4}))?\.?$/.exec(x);
  if (!m) return '';
  const year = m[3] ? (m[3].length===2?'20'+m[3]:m[3]) : oldStart.slice(0,4);
  return year+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
}
function transferCloseBlank(row) {
  return row.every((c,i) => (i===1 || c.v==='') && !c.f &&
    (!c.n || (i===3 && c.n.trim()===TRANSFER_CLOSE_NOTE)));
}
function transferCloseSnapshotGrid(sheet) {
  const merges=sheet.getRange(3,2,sheet.getMaxRows()-2,1).getMergedRanges();
  const last=Math.max(3,sheet.getLastRow(),...merges.map(m=>m.getLastRow()));
  const range=sheet.getRange(1,1,last,Math.max(22,sheet.getLastColumn()));
  const v=range.getValues(), f=range.getFormulas(), n=range.getNotes();
  return v.map((row,r)=>row.map((value,c)=>({v:value,f:f[r][c],n:n[r][c]})));
}
// Pure planner: accepts a full grid including reserved rows and all columns.
// A partially occupied row is preserved; all exactly matched pairs in the reporting period
// are cleared. Unknowns, mismatched dates, duplicate IDs and missing eligible
// items stop the entire operation before any write.
function planTransferPeriodClose(grid, items, period, oldStart, sheetId) {
  const cols=Math.max(22,...grid.map(r=>r.length));
  const rows=grid.map(r=>Array.from({length:cols},(_,i)=>({...{v:'',f:'',n:''},...(r[i]||{})})));
  if (rows[0][1].v!=='Отправитель' || rows[0][3].v!=='Наименование') throw Error('Изменилась шапка перемещений');
  const recipients = new Map(), senders = [];
  for (let c=6;c<22;c+=2) {
    const name=transferCloseAlias(rows[1][c].v);
    if (!name || recipients.has(name)) throw Error('Неоднозначный получатель: '+name);
    recipients.set(name,c);
  }
  for (let r=2;r<rows.length;r++) if(String(rows[r][1].v).trim()) senders.push(r);
  if(senders.length!==recipients.size || senders[0]!==2 || new Set(senders.map(r=>transferCloseAlias(rows[r][1].v))).size!==senders.length) throw Error('Некорректные блоки отправителей');
  const known=new Map(items.map(i=>[i.id,i]));
  if(known.size!==items.length) throw Error('Повтор ID в базе');
  const eligible = i => i.status!=='draft' && i.sent_day>=oldStart && i.sent_day<period.start &&
    i.sender!=='Хэппи' && i.recipient!=='Хэппи';
  const expected = items.filter(eligible).map(i=>i.id).sort();
  const seen=new Set(), archived=[], requests=[], stats=[];
  const range=(r,a,b,rEnd=r+1)=>({sheetId,startRowIndex:r,endRowIndex:rEnd,startColumnIndex:a,endColumnIndex:b});
  function clear(r,a,b) {
    requests.push({repeatCell:{range:range(r,a,b),cell:{},fields:'userEnteredValue,note'}});
    for(let c=a;c<b;c++) rows[r][c]={v:'',n:'',f:''};
  }
  function bg(r,c) {
    requests.push({repeatCell:{range:range(r,c,c+1),cell:{userEnteredFormat:{backgroundColorStyle:{rgbColor:{red:1,green:1,blue:1}}}},fields:'userEnteredFormat.backgroundColorStyle'}});
  }
  function rename(r,c,name) {
    if(String(rows[r][c].v).trim()!==name)
      requests.push({updateCells:{start:{sheetId,rowIndex:r,columnIndex:c},rows:[{values:[{userEnteredValue:{stringValue:name}}]}],fields:'userEnteredValue'}});
  }
  for(const [name,c] of recipients) rename(1,c,name);
  for(let b=0;b<senders.length;b++) {
    const start=senders[b],end=(senders[b+1]??rows.length)-1;
    const sender=transferCloseAlias(rows[start][1].v);
    if(!recipients.has(sender)) throw Error('Отправитель отсутствует в шапке: '+sender);
    rename(start,1,sender);
    for(let r=start;r<=end;r++) {
      const row=rows[r];
      if(transferCloseBlank(row)) continue;
      const linked=[];
      for(let c=6;c<22;c+=2) {
        const a=row[c],z=row[c+1];
        const tags=a.n.split('\n').map(s=>transferCloseTag.exec(s)).filter(Boolean);
        if(a.v==='' && z.v==='' && !a.f && !z.f && !a.n && !z.n) continue;
        if(tags.length!==1 || a.f || z.f || a.v==='' || !known.has(tags[0][1])) throw Error('Неоднозначная ячейка: '+(r+1)+':'+(c+1));
        const id=tags[0][1], i=known.get(id);
        const recipient=transferCloseAlias(rows[1][c].v);
        if(seen.has(id)) throw Error('Повтор позиции '+id);
        seen.add(id);
        if(transferCloseAlias(i.sender)!==sender || transferCloseAlias(i.recipient)!==recipient ||
           transferCloseProduct(row[3].v)!==transferCloseProduct(i.product) ||
           transferCloseKey(row[4].v)!==transferCloseKey(i.unit) ||
           transferCloseDay(row[2].v,oldStart)!==i.sent_day ||
           Number(String(a.v).replace(',','.'))!==Number(i.sent_quantity))
          throw Error('Таблица не совпадает с базой: строка '+(r+1));
        if(eligible(i)) {
          const label=({completed:'Принято',cancelled:'Отменено',pending_receipt:'Ожидает приёмки',pending_sender:'Расхождение приёмки',disputed:'Расхождение приёмки'})[i.status];
          if(String(z.v).trim()!==label) throw Error('Не совпадает статус: строка '+(r+1));
        }
        linked.push({id,c,archive:eligible(i)});
      }
      if(!linked.length) throw Error('Несвязанная строка '+(r+1));
      const removing=linked.filter(x=>x.archive);
      if(!removing.length) continue;
      if(row.some(c=>c.f) || row[0].v!=='' || row[0].n || row.slice(22).some(c=>c.v!==''||c.n))
        throw Error('Защищённые данные в строке '+(r+1));
      for(const x of removing) {
        if(x.c===recipients.get(sender)) throw Error('Перемещение самому себе');
        clear(r,x.c,x.c+2); bg(r,x.c+1); archived.push(x.id);
      }
      if(removing.length===linked.length) clear(r,2,6);
    }
    const blanks=[];
    for(let r=start;r<=end;r++) if(transferCloseBlank(rows[r])) blanks.push(r);
    stats.push({sender,start,end,blanks});
  }
  archived.sort();
  if(JSON.stringify(expected)!==JSON.stringify(archived)) throw Error('Не все позиции периода есть в таблице: ожидается '+expected.length+', найдено '+archived.length);
  // Remove only verified empty interior rows; never delete sender anchors or
  // bottom-border rows. Changes run bottom-up so row coordinates remain valid.
  for(const block of [...stats].reverse()) {
    const {start,end,blanks}=block;
    if(blanks.length>3) {
      const remove=blanks.filter(r=>r!==start&&r!==end).slice(0,blanks.length-3).reverse();
      if(remove.length!==blanks.length-3) throw Error('Нельзя безопасно сократить блок '+block.sender);
      for(const r of remove) requests.push({deleteDimension:{range:{sheetId,dimension:'ROWS',startIndex:r,endIndex:r+1}}});
    } else if(blanks.length<3) {
      const extra=3-blanks.length;
      if(end<=start) throw Error('Слишком короткий блок '+block.sender);
      const template=blanks.find(r=>r<end)??end;
      const shifted=template===end?end+extra:template;
      requests.push({insertDimension:{range:{sheetId,dimension:'ROWS',startIndex:end,endIndex:end+extra},inheritFromBefore:true}});
      const self=recipients.get(block.sender);
      for(let r=end;r<end+extra;r++) {
        for(const [a,b] of [[2,self],[self+2,22]]) {
          if(a>=b) continue;
          for(const pasteType of ['PASTE_FORMAT','PASTE_DATA_VALIDATION']) requests.push({copyPaste:{source:range(shifted,a,b),destination:range(r,a,b),pasteType,pasteOrientation:'NORMAL'}});
        }
      }
      // The inserted rows are inside the sender merge; the self pair may be
      // inherited as a merge, so no value or formatting write touches that pair.
    }
  }
  return {archiveItemIds:archived,requests,blocks:stats.map(b=>({sender:b.sender,emptyBeforeCompaction:b.blanks.length,emptyAfter:3})),retained:seen.size-archived.length};
}

function transferCloseBusy() {
  return Boolean(PropertiesService.getScriptProperties().getProperty(TRANSFER_CLOSE_BUSY));
}
function transferCloseAction(url,token,action,body) {
  const response=UrlFetchApp.fetch(url+(url.includes('?')?'&':'?')+'action='+action,{
    method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+token},
    payload:JSON.stringify(body||{}),muteHttpExceptions:true,followRedirects:false
  });
  const result=JSON.parse(response.getContentText()||'{}');
  if(response.getResponseCode()!==200) throw Error(result.error||('Ошибка закрытия HTTP '+response.getResponseCode()));
  return result;
}
function transferCloseBatch(book,requests) {
  const response=UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(book.getId())+':batchUpdate',{
    method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},
    payload:JSON.stringify({requests}),muteHttpExceptions:true
  });
  if(response.getResponseCode()!==200) throw Error('Google Sheets batchUpdate HTTP '+response.getResponseCode()+': '+response.getContentText().slice(0,300));
}
function transferCloseMarked(sheet,id) {
  return sheet.getDeveloperMetadata().some(m=>m.getKey()===TRANSFER_CLOSE_MARKER&&m.getValue()===id);
}
function transferCloseItems(items) {
  return items.map(i=>({id:i.id,transfer_id:i.transfer.id,sent_day:Utilities.formatDate(new Date(i.transfer.sent_at),'Europe/Moscow','yyyy-MM-dd'),status:i.transfer.status,sender:i.transfer.sender.name,recipient:i.transfer.recipient.name,product:i.product.name,unit:i.product.unit,sent_quantity:i.sent_quantity,received_quantity:i.received_quantity}));
}
// Called under the same ScriptLock as the sync and reserve. Returns true if
// a close job was processed or is blocked; caller must not perform normal sync.
function processTransferCloseJob(book,matrix,url,exportToken,receiptToken) {
  if(!receiptToken) return false;
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty('TRANSFER_CLOSE_ENABLED')!=='true') return transferCloseBusy();
  const job=transferCloseAction(url,receiptToken,'claim-close',{});
  if(!job || !job.id) {
    props.deleteProperty(TRANSFER_CLOSE_BUSY);
    return false;
  }
  props.setProperty(TRANSFER_CLOSE_BUSY,job.id);
  let prepared=Boolean(job.archive_id);
  try {
    const period=validateTransferPeriod({start:job.period_start,end:job.period_end});
    if(!transferCloseMarked(matrix,job.id)) {
      if(transferMatrixRevision()!==job.sheet_revision) throw Error('Google Таблица изменилась после скачивания');
      let plan=job.sheet_plan;
      if(!prepared) {
        const items=transferCloseItems(transferExportRequest(url,exportToken));
        plan=planTransferPeriodClose(transferCloseSnapshotGrid(matrix),items,period,job.previous_start,matrix.getSheetId());
        const backupName='Архив_'+job.previous_start+'_'+job.id;
        if(!book.getSheetByName(backupName)) matrix.copyTo(book).setName(backupName).hideSheet();
        SpreadsheetApp.flush();
        if(transferMatrixRevision()!==job.sheet_revision) throw Error('Таблица изменилась при резервном копировании');
        // If this request times out, never assume it failed. A subsequent
        // claim returns the committed archive/plan and resumes idempotently.
        const result=transferCloseAction(url,receiptToken,'prepare-close',{id:job.id,sheet_revision:job.sheet_revision,item_ids:plan.archiveItemIds,plan,archive_name:backupName});
        prepared=true;
        if(!result.archive_id) throw Error('Архив не подтверждён сервером');
      }
      if(!plan || !Array.isArray(plan.requests)) throw Error('Отсутствует сохранённый план');
      if(transferMatrixRevision()!==job.sheet_revision) throw Error('Таблица изменилась после сохранения архива. Требуется сверка.');
      const marker={createDeveloperMetadata:{developerMetadata:{metadataKey:TRANSFER_CLOSE_MARKER,metadataValue:job.id,visibility:'DOCUMENT',location:{sheetId:matrix.getSheetId()}}}};
      transferCloseBatch(book,[...plan.requests,marker]);
      SpreadsheetApp.flush();
    }
    if(!transferCloseMarked(matrix,job.id)) throw Error('Google не подтвердил атомарное обновление');
    const reserve=transferReservePlan(matrix).map(b=>({sender:b.sender,blank:b.blank.length}));
    if(reserve.length!==8 || reserve.some(b=>b.blank!==3)) throw Error('Проверка трёх свободных строк не пройдена: '+JSON.stringify(reserve));
    props.setProperties({TRANSFER_PERIOD_START:period.start,TRANSFER_PERIOD_END:period.end});
    transferCloseAction(url,receiptToken,'complete-close',{id:job.id});
    props.deleteProperty(TRANSFER_CLOSE_BUSY);
    return true;
  } catch(error) {
    // Server refuses to fail a prepared job; this makes uncertain HTTP results
    // safe. Keep sync suspended until the prepared job is recovered.
    try {
      const result=transferCloseAction(url,receiptToken,'report-close-error',{id:job.id,error_message:String(error).slice(0,900)});
      if(result.status==='failed') props.deleteProperty(TRANSFER_CLOSE_BUSY);
    } catch (reportError) { console.error(String(reportError)); }
    console.error(String(error));
    return true;
  }
}
// Read-only diagnostic against live source; no new tab, no change to Google or DB.
function previewTransferCloseSafe() {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(10000)) throw Error('Синхронизация занята');
  try {
    const p=PropertiesService.getScriptProperties();
    const book=SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID);
    const sheet=book.getSheets().find(s=>s.getSheetId()===72009819);
    const items=transferCloseItems(transferExportRequest(p.getProperty('TRANSFER_EXPORT_URL'),p.getProperty('TRANSFER_SHEETS_TOKEN')));
    const old=readTransferActivePeriod()||{start:'2026-12-01',end:'2026-12-31'};
    const start=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd');
    const [year,month]=start.split('-').map(Number);
    const period={start,end:new Date(Date.UTC(year,month+1,0)).toISOString().slice(0,10)};
    const plan=planTransferPeriodClose(transferCloseSnapshotGrid(sheet),items,period,old.start,sheet.getSheetId());
    console.log(JSON.stringify({archiveItems:plan.archiveItemIds.length,retained:plan.retained,blocks:plan.blocks,requests:plan.requests.length,productionChanged:false}));
  } finally {lock.releaseLock();}
}


// Integration test: copies the transfer tab to a new, private workbook owned
// by the executing account. Does not change the production sheet or database.
function testTransferCloseOnCopy() {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(10000)) throw Error('Синхронизация занята');
  try {
    const props=PropertiesService.getScriptProperties();
    const source=SpreadsheetApp.openById(TRANSFER_SPREADSHEET_ID);
    const matrix=source.getSheets().find(s=>s.getSheetId()===72009819);
    const items=transferCloseItems(transferExportRequest(props.getProperty('TRANSFER_EXPORT_URL'),props.getProperty('TRANSFER_SHEETS_TOKEN')));
    const old=readTransferActivePeriod()||{start:'2026-12-01',end:'2026-12-31'};
    const start=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd');
    const [year,month]=start.split('-').map(Number);
    const period={start,end:new Date(Date.UTC(year,month+1,0)).toISOString().slice(0,10)};
    const test=SpreadsheetApp.create('Bar Manager TEST — архив перемещений '+start);
    const copy=matrix.copyTo(test).setName('Перемещения — тест');
    SpreadsheetApp.flush();
    const plan=planTransferPeriodClose(transferCloseSnapshotGrid(copy),items,period,old.start,copy.getSheetId());
    const marker=Utilities.getUuid();
    transferCloseBatch(test,[...plan.requests,{createDeveloperMetadata:{developerMetadata:{metadataKey:TRANSFER_CLOSE_MARKER,metadataValue:marker,visibility:'DOCUMENT',location:{sheetId:copy.getSheetId()}}}}]);
    SpreadsheetApp.flush();
    const reserve=transferReservePlan(copy).map(b=>({sender:b.sender,blank:b.blank.length}));
    if(!transferCloseMarked(copy,marker)||reserve.length!==8||reserve.some(b=>b.blank!==3)) throw Error('Проверка копии не пройдена: '+JSON.stringify(reserve));
    console.log(JSON.stringify({ok:true,testUrl:test.getUrl(),archiveItems:plan.archiveItemIds.length,retained:plan.retained,reserve,productionChanged:false}));
  } finally {lock.releaseLock();}
}

// Smoke test after the server rollout. The close-request gate must still be off;
// no job may be queued. No data are archived or changed.
function verifyTransferCloseEndpoints() {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(10000))throw Error('Синхронизация занята');
  try {
    const p=PropertiesService.getScriptProperties(), url=p.getProperty('TRANSFER_EXPORT_URL');
    const items=transferExportRequest(url,p.getProperty('TRANSFER_SHEETS_TOKEN'));
    const queue=transferCloseAction(url,p.getProperty('TRANSFER_SHEETS_RECEIPT_TOKEN'),'claim-close',{});
    if(queue.id)throw Error('В очереди уже есть запрос; тест прекращён');
    console.log(JSON.stringify({ok:true,activeItems:items.length,queueEmpty:true,productionChanged:false}));
  }finally{lock.releaseLock();}
}
