const TRANSFER_RESERVE_SPREADSHEET = '16np_sQymcag7f5MepimuLeUjKidn3qrk2SB8GNwle2o';
const TRANSFER_RESERVE_TAB = 72009819;
const TRANSFER_RESERVE_SIZE = 3;
function installTransferRowReserve() {
  const triggers = ScriptApp.getProjectTriggers();
  if (!triggers.some(t => t.getHandlerFunction() === 'onTransferReserveEdit')) ScriptApp.newTrigger('onTransferReserveEdit').forSpreadsheet(TRANSFER_RESERVE_SPREADSHEET).onEdit().create();
  if (!triggers.some(t => t.getHandlerFunction() === 'maintainTransferRowReserve')) ScriptApp.newTrigger('maintainTransferRowReserve').timeBased().everyMinutes(5).create();
  maintainTransferRowReserve();
}
function onTransferReserveEdit(event) {
  if (!event || !event.range) return;
  const r = event.range;
  if (r.getSheet().getSheetId() === TRANSFER_RESERVE_TAB && r.getLastRow() >= 3 && r.getColumn() <= 22 && r.getLastColumn() >= 3) maintainTransferRowReserve();
}
function transferReserveBlank(values, formulas, notes) {
  return !values.some((v,c) => c !== 1 && v !== '') && !formulas.some(Boolean) && !notes.some((n,c) => n && !(c === 3 && n.trim() === 'Сначала укажите дату отправки в столбце C, затем выберите наименование товара.'));
}
function copyTransferEntryRow(sheet, sourceRow, targetRow) {
  const source = sheet.getRange(sourceRow,3,1,20), target = sheet.getRange(targetRow,3,1,20);
  const merges = [...source.getMergedRanges(), ...target.getMergedRanges()];
  let first = 3;
  for (let c=3;c<=23;c++) {
    if (c!==23 && !merges.some(m=>c>=m.getColumn() && c<=m.getLastColumn())) continue;
    if(c>first){const from=sheet.getRange(sourceRow,first,1,c-first),to=sheet.getRange(targetRow,first,1,c-first);from.copyTo(to,SpreadsheetApp.CopyPasteType.PASTE_FORMAT,false);from.copyTo(to,SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION,false);}
    first=c+1;
  }
}
function transferReservePlan(sheet) {
  const last = Math.max(3,sheet.getLastRow());
  const merges = sheet.getRange(3,2,sheet.getMaxRows()-2,1).getMergedRanges();
  const end = Math.max(last,...merges.map(m=>m.getLastRow()));
  const range=sheet.getRange(1,1,end,sheet.getLastColumn());
  const v=range.getValues(), f=range.getFormulas(), n=range.getNotes();
  if(v[0][1]!=='Отправитель'||v[0][3]!=='Наименование')throw new Error('Изменилась шапка');
  const starts=v.flatMap((r,i)=>i>=2&&String(r[1]).trim()?[i+1]:[]);
  return starts.map((start,i)=>{
    const finish=starts[i+1]?starts[i+1]-1:end;
    const blank=[], protectedRows=[];
    for(let r=start;r<=finish;r++){
      if(transferReserveBlank(v[r-1],f[r-1],n[r-1]))blank.push(r);
      else if(v[r-1][3]==='')protectedRows.push({row:r,values:v[r-1].flatMap((x,c)=>c!==1&&x!==''?[{column:c+1,value:String(x)}]:[]),notes:n[r-1].flatMap((x,c)=>x?[{column:c+1,note:x}]:[]),formulas:f[r-1].flatMap((x,c)=>x?[c+1]:[])});
    }
    return {sender:v[start-1][1],start,end:finish,blank,protectedRows};
  });
}
function testTransferRowReserve(){const sheet=SpreadsheetApp.openById(TRANSFER_RESERVE_SPREADSHEET).getSheets().find(s=>s.getSheetId()===TRANSFER_RESERVE_TAB);console.log(JSON.stringify(transferReservePlan(sheet),null,2));}
function maintainTransferRowReserve() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    if (transferCloseBusy()) return;
    const sheet = SpreadsheetApp.openById(TRANSFER_RESERVE_SPREADSHEET).getSheets().find(s => s.getSheetId() === TRANSFER_RESERVE_TAB);
    if (!sheet) throw new Error('Вкладка перемещений не найдена');
    maintainTransferRowReserveLocked(sheet);
  } finally { lock.releaseLock(); }
}
function maintainTransferRowReserveLocked(sheet) {
  const blocks = transferReservePlan(sheet);
  for (const block of blocks.reverse()) {
    const {start, end, blank, sender} = block;
    const extra = TRANSFER_RESERVE_SIZE - blank.length;
    if (extra > 0) {
      if (end <= start) throw new Error('Слишком короткий блок: ' + sender);
      const template = blank[blank.length - 1] ?? end;
      sheet.insertRowsBefore(end, extra);
      const source = template < end ? template : template + extra;
      for (let r = end; r < end + extra; r++) copyTransferEntryRow(sheet, source, r);
    } else if (extra < 0) {
      const removable = blank.filter(r => r !== start && r !== end);
      for (const r of removable.slice(0, -extra).reverse()) {
        const range = sheet.getRange(r, 1, 1, sheet.getLastColumn());
        if (transferReserveBlank(range.getValues()[0], range.getFormulas()[0], range.getNotes()[0])) sheet.deleteRow(r);
      }
    }
  }
  restoreTransferCatalogRulesLocked(sheet);
  SpreadsheetApp.flush();
  console.log(JSON.stringify(transferReservePlan(sheet).map(b => ({sender:b.sender, blank:b.blank.length, protectedRows:b.protectedRows.length})), null, 2));
}

/** Rebuild row-dependent catalog validation after structural changes.
 * Never modifies transfer values, notes, or receipt status cells. */
function restoreTransferCatalogRulesLocked(sheet) {
  const book = sheet.getParent();
  const catalog = book.getSheetByName('Справочник');
  const lists = book.getSheetByName('Списки по дате');
  if (!catalog || !lists) throw Error('Не найден справочник или Списки по дате');
  const blocks = transferReservePlan(sheet);
  if (!blocks.length) return;
  const count = Math.max(...blocks.map(b => b.end)) - 2;
  const width = Math.max(1, catalog.getLastRow() - 1);
  if (lists.getMaxRows() < count) lists.insertRowsAfter(lists.getMaxRows(), count - lists.getMaxRows());
  if (lists.getMaxColumns() < width) lists.insertColumnsAfter(lists.getMaxColumns(), width - lists.getMaxColumns());
  const name = sheet.getName().replace(/'/g, "''");
  const formula = '=IF(IFERROR(ISNUMBER(INDIRECT("\'' + name + '\'!C"&ROW()+2)),FALSE),TRANSPOSE(FILTER(\'Справочник\'!$A$2:$A,\'Справочник\'!$A$2:$A<>"")),"")';
  const anchors = lists.getRange(1,1,count,1);
  const old = anchors.getFormulas();
  if (old.some(r => r[0] !== formula)) anchors.setFormulas(Array.from({length:count},()=>[formula]));
  const rules = Array.from({length:count},(_,i)=>[SpreadsheetApp.newDataValidation()
    .requireValueInRange(lists.getRange(i+1,1,1,width),true)
    .setAllowInvalid(false)
    .setHelpText('Сначала укажите дату отправки в столбце C, затем выберите наименование товара.')
    .build()]);
  const products = sheet.getRange(3,4,count,1);
  const existing = products.getDataValidations();
  const same = existing.every((row,i)=>{
    const rule=row[0];
    if(!rule || rule.getAllowInvalid() || rule.getCriteriaType()!==SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE) return false;
    const args=rule.getCriteriaValues(), range=args[0];
    return range.getSheet().getSheetId()===lists.getSheetId() && range.getRow()===i+1 && range.getColumn()===1 && range.getNumColumns()===width && args[1]===true && rule.getHelpText()===rules[i][0].getHelpText();
  });
  if(!same) products.setDataValidations(rules);
}
