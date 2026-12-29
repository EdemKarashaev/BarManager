// Pure request builder for a verified native Google Sheets snapshot.
// The caller must first archive the exact source workbook, verify that its
// revision has not changed, and hold the existing script lock. Never call
// batchUpdate with these requests before those checks have passed.
const WRITEOFF_ROLLOVER_TABS = {...TABS,'Хэппи':446762836};

function writeoffRolloverTitle(spec) {
  const [year,month]=spec.end.split('-').map(Number);
  const names='Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(' ');
  return 'Списания Бар '+names[month-1]+' '+year;
}

function buildWriteoffRolloverRequests(meta,grids,before,after,snapshotId,reviewByTab) {
  if(typeof snapshotId!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(snapshotId))
    throw Error('Нет сохранённого снимка');
  if(!reviewByTab||Object.values(reviewByTab).some(rows=>rows.length))
    throw Error('Есть строки на ручной проверке. Архивирование не очистит их без решения администратора.');
  if(before.start===after.start && before.end===after.end) throw Error('Выберите другой период');
  const oldTotal=3+before.dates.length, total=3+after.dates.length;
  const requests=[];
  for(const [name,sheetId] of Object.entries(WRITEOFF_ROLLOVER_TABS)) {
    const sheet=meta.sheets.find(s=>s.properties?.sheetId===sheetId && s.properties?.title===name);
    const grid=grids[name];
    const rowCount=sheet?.properties?.gridProperties?.rowCount;
    if(!sheet||!grid||!Number.isInteger(rowCount)||rowCount<3||grid.length>rowCount||
      !before.dates.every((date,i)=>Number(grid[1]?.[i+3])===Number(date.slice(-2)))||
      String(grid[1]?.[oldTotal]||'').trim()!=='Итого:')
      throw Error('Проверьте даты и лист '+name);

    // Every total is relocated to the true total column. Unknown formulas in
    // date cells are blocked rather than silently removed.
    const totals=[];
    const totalPattern=(rowNo)=>new RegExp('^=SUM\\([A-Z]+?'+rowNo+':[A-Z]+?'+rowNo+'\\)$','i');
    for(let i=2;i<grid.length;i++) {
      const row=grid[i]||[], n=i+1, validTotal=totalPattern(n);
      const old=row[oldTotal];
      let totalRow=typeof old==='string'&&validTotal.test(old);
      if(old!=null&&old!==''&&!totalRow) throw Error('Неизвестный итог '+name+' '+n);
      for(let d=3;d<oldTotal;d++) {
        const v=row[d];
        if(typeof v==='string'&&v.startsWith('=')) {
          if(!validTotal.test(v)) throw Error('Неизвестная формула '+name+' '+n);
          totalRow=true;
        }
      }
      if(totalRow) totals.push(i);
    }

    if(total>oldTotal) requests.push({insertDimension:{
      range:{sheetId,dimension:'COLUMNS',startIndex:oldTotal,endIndex:total},
      inheritFromBefore:true,
    }});
    if(total<oldTotal) requests.push({deleteDimension:{
      range:{sheetId,dimension:'COLUMNS',startIndex:total,endIndex:oldTotal},
    }});
    requests.push({updateCells:{
      start:{sheetId,rowIndex:1,columnIndex:3},
      rows:[{values:after.dates.map(date=>({
        userEnteredValue:{numberValue:Number(date.slice(-2))},
        userEnteredFormat:{numberFormat:{type:'NUMBER',pattern:'0'}},
      }))}],
      fields:'userEnteredValue,userEnteredFormat.numberFormat',
    }});
    const body={sheetId,startRowIndex:2,endRowIndex:rowCount,startColumnIndex:3,endColumnIndex:total};
    requests.push({updateCells:{range:body,rows:[],fields:'userEnteredValue'}});
    requests.push({setDataValidation:{range:body,rule:{
      condition:{type:'CUSTOM_FORMULA',values:[{userEnteredValue:'=1=0'}]},
      strict:true,inputMessage:'Дождитесь синхронизации даты с Bar Manager.',
    }}});
    for(const row of totals) {
      const n=row+1;
      requests.push({updateCells:{
        start:{sheetId,rowIndex:row,columnIndex:total},
        rows:[{values:[{userEnteredValue:{formulaValue:'=SUM(D'+n+':'+columnLetter(total)+n+')'}}]}],
        fields:'userEnteredValue',
      }});
    }
  }
  requests.push({updateSpreadsheetProperties:{properties:{title:writeoffRolloverTitle(after)},fields:'title'}});
  requests.push({createDeveloperMetadata:{developerMetadata:{
    metadataKey:'bm_writeoff_rollover',
    metadataValue:JSON.stringify({snapshotId,start:after.start,end:after.end}),
    location:{spreadsheet:true},visibility:'DOCUMENT',
  }}});
  return requests;
}
