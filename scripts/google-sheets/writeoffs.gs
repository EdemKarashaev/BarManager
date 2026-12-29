// Standalone private Apps Script. Enable the Google Sheets advanced service.
const BOOK = '1XpEMWM_ic2eEruqCYpYloklPLsdsakChW6WQooe0lwY';
const TABS = {"Озерки":924390137,"Васька":196829976,"Восход":325246496,"Фьюче":0,"Площадь":2030720532,"ЮЗ":1752651324,"Победа":1664528142};
const endpoint = 'https://cdiunbffdbyzmmthehic.supabase.co/rest/v1/rpc/bm_sheet_dec26';

function exchange(tab, rows, month, job) {
  const props = PropertiesService.getScriptProperties();
  const api = props.getProperty('PUBLISHABLE_KEY');
  if (!api || !api.startsWith('sb_publishable_')) throw Error('Проверьте PUBLISHABLE_KEY');
  const cache=CacheService.getUserCache();
  let token=cache.get('sheet_session');
  if(!token) {
    const email=props.getProperty('SYNC_EMAIL'), password=props.getProperty('SYNC_PASSWORD');
    if(!email||!password) throw Error('Проверьте свойства проекта');
    const login=UrlFetchApp.fetch(endpoint.split('/rest/')[0]+'/auth/v1/token?grant_type=password',{
      method:'post',contentType:'application/json',headers:{apikey:api},
      payload:JSON.stringify({email,password}),muteHttpExceptions:true
    });
    if(login.getResponseCode()!==200) throw Error('Не удалось войти в Supabase');
    const session=JSON.parse(login.getContentText());
    token=session.access_token;
    if(!token) throw Error('Нет сеанса Supabase');
    cache.put('sheet_session',token,Math.max(1,Math.min(3000,session.expires_in-120)));
  }
  const res = UrlFetchApp.fetch(job ? endpoint.replace('bm_sheet_dec26','bm_writeoff_export_worker') : month ? endpoint.replace('bm_sheet_dec26','bm_sheet_month') : endpoint, {
    method:'post', contentType:'application/json', headers:{apikey:api,Authorization:'Bearer '+token},
    payload:JSON.stringify(job || {p_tab:tab,p_rows:rows,p_month:month && month+'-01'}),muteHttpExceptions:true
  });
  if (res.getResponseCode() !== 200) {
    if(res.getResponseCode()===401) cache.remove('sheet_session');
    throw Error('Supabase HTTP '+res.getResponseCode()+' '+String(JSON.parse(res.getContentText()).code || ''));
  }
  return JSON.parse(res.getContentText());
}

function normalized(label) {
  return String(label || '').normalize('NFKC').trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ');
}
function numberOf(v) {
  if(typeof v==='number') return Number.isFinite(v) ? v : null;
  if(typeof v!=='string' || !/^\d+([,.]\d+)?$/.test(v.trim())) return null;
  return Number(v.trim().replace(',','.'));
}
// These named rows were found with December-template residue in future
// January cells. The administrator explicitly asked to keep them for review.
const INITIAL_REVIEW_ROWS={
  'Фьюче':['СИРОП В АССОРТИМЕНТЕ','КОФЕ ДРИП  ШТ.'],
  'Площадь':['Мандарин','СИРОП В АССОРТИМЕНТЕ'],
};
function reviewRows(tab,grid,db,spec,props,apply) {
  const prop='writeoff_review_'+TABS[tab];
  const saved=props.getProperty(prop);
  const review=new Set(saved===null ? (INITIAL_REVIEW_ROWS[tab]||[]).map(normalized) : JSON.parse(saved));
  for(let row=2;row<grid.length;row++) {
    const name=normalized(grid[row]?.[0]);
    if(name && grid[row].slice(db.through+3,spec.dates.length+3).some(v=>v!=null&&String(v).trim()!==''))
      review.add(name);
  }
  if(apply) {
    const value=JSON.stringify([...review].sort());
    if(value.length>8000) throw Error('Слишком много строк на ручной проверке');
    if(saved!==value) props.setProperty(prop,value);
  }
  return review;
}
function plan(tab, grid, db, spec, blocked=new Set()) {
  const count=spec.dates.length, totalCol=3+count;
  if (!Object.prototype.hasOwnProperty.call(TABS,tab) ||
      !spec.dates.every((date,i)=>Number(grid[1]?.[i+3])===Number(date.slice(-2))) ||
      String(grid[1]?.[totalCol]||'').trim()!=='Итого:')
    throw Error('Проверьте лист и даты');
  // Quarantine future values immediately, even in a read-only preview.
  // The recurring worker persists these names so that a future quantity can
  // never turn into an automatic import merely because the day has arrived.
  const frozen=new Set(blocked);
  for(let row=2;row<grid.length;row++) {
    const name=normalized(grid[row]?.[0]);
    if(name && grid[row].slice(db.through+3,totalCol).some(v=>v!=null&&String(v).trim()!=='')) frozen.add(name);
  }
  const names = new Map(), keys = new Map();
  const issues=[...frozen].map(name=>'Ручная проверка: '+name), imports=[], writes=[], validations=[];
  function index(map,label,id) {
    const n=normalized(label);
    if(n) map.set(n,map.has(n)?null:id);
  }
  grid.forEach((row,i)=>index(names,row[0],i));
  Object.keys(db.rules).forEach(k=>index(keys,db.rules[k].name,k));
  let next=grid.length;
  while(next>2 && !grid[next-1].slice(0,totalCol).some(v=>v!=='' && v!=null)) next--;
  for (const [k,r] of Object.entries(db.rules)) {
    const n=normalized(r.name);
    let row=names.get(n);
    const oldName = n==='вино хаус(все коробки и весь адагум))' && ['t:8','t:9'].includes(k)
      ? 'вино хаус(альма, цвайгельт, пэт)' : n==='вино безалкогольное пино гри' && k==='t:7' ? 'вино б/а' : '';
    if(row===undefined && oldName && !keys.has(oldName) && names.has(oldName)){
      row=names.get(oldName);
      keys.set(oldName,k);
    }
    if(frozen.has(n) || (row!==undefined && frozen.has(normalized(grid[row]?.[0])))) continue;
    if(!n || keys.get(n)!==k || row===null || row<2) {issues.push('Неоднозначная строка '+r.name); continue;}
    if(row===undefined) {
      if(!Object.values(db.days).some(a=>a.values[k]!=null)) continue;
      row=next++;
      writes.push({row,col:0,value:r.name});
      if(!grid[row]?.[totalCol]) writes.push({row,col:totalCol,value:'=SUM(D'+(row+1)+':'+columnLetter(totalCol)+(row+1)+')'});
    }
    reconcile(grid,db,row,k,r,{imports,writes,validations,issues});
  }
  grid.forEach((row,i)=>{
    // Correct only the exact January-only template totals we observed in this period.
    if(frozen.has(normalized(row[0]))) return;
    if(count===35 && spec.dates[0]==='2026-12-28' && row[totalCol]==='=SUM(H'+(i+1)+':AL'+(i+1)+')')
      writes.push({row:i,col:totalCol,value:'=SUM(D'+(i+1)+':AL'+(i+1)+')'});
    if(i>1 && !keys.has(normalized(row[0])) && row.slice(3,3+db.through).some(c=>c!=='' && c!=null))
      issues.push('Нет точного совпадения в приложении, строка '+(i+1));
  });
  return {imports,writes,validations,issues};
}

function reconcile(grid,db,row,k,r,{imports,writes,validations,issues}) {
    validations.push({row,limit:r.limit,daily:r.daily});
    for(let d=1;d<=db.through;d++) {
      const col=d+2, cell=grid[row]?.[col] ?? '', a=db.days[d];
      if(a?.status==='draft') continue;
      const q=numberOf(cell), app=a?.values[k];
      const where='R'+(row+1)+'C'+(col+1);
      if(typeof cell==='string' && cell.startsWith('=')){issues.push('Формула '+where);continue;}
      if(app!=null) {
        if(typeof app!=='number' || !Number.isFinite(app)) throw Error('Некорректные данные приложения');
        if(q!==app) {
          if(cell!=='') issues.push('Приоритет приложения '+where+' '+cell+' → '+app);
          writes.push({row,col,value:app});
        }
      } else if(cell!=='') {
        if(db.removed[d+':'+k]) {
          writes.push({row,col,value:null});
          issues.push('Удалено в приложении '+where);
        } else if(q===null || q<0 || q>1000000 || !r.daily || (r.limit!=null && q>r.limit)) {
          issues.push('Оформите в приложении '+where);
        } else if(a?.status==='approved'||a?.empty) {
          issues.push('Проверьте закрытый день '+where);
        } else imports.push({k,day_no:d,q,label:r.name});
      }
    }
}
function columnLetter(oneBased) {
  let label='';
  for(let n=oneBased;n>0;n=Math.floor((n-1)/26)) label=String.fromCharCode(65+(n-1)%26)+label;
  return label;
}
function readGrid(tab,spec) {
  const rows=Sheets.Spreadsheets.Values.get(BOOK,"'"+tab+"'!A1:"+columnLetter(4+spec.dates.length),{valueRenderOption:'FORMULA'}).values || [];
  if(rows.length<3 || rows.length>1500) throw Error('Неожиданный размер листа');
  return rows;
}
function applyPlan(tab, before, result, through, spec) {
  const sheetId=TABS[tab];
  const store=PropertiesService.getScriptProperties(), prop='limits_'+sheetId;
  const stamp=Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify([spec.dates[0],spec.dates.at(-1),through,result.validations])));
  const refresh=store.getProperty(prop)!==stamp;
  const requests=cellChanges(sheetId,result,through,refresh,spec.dates.length,3+spec.dates.length);
  if(!requests.length) return;
  if(JSON.stringify(readGrid(tab,spec))!==JSON.stringify(before)) throw Error('Лист изменился, повтор через 5 минут');
  Sheets.Spreadsheets.batchUpdate({requests},BOOK);
  if(refresh) store.setProperty(prop,stamp);
}
function cellChanges(sheetId,result,through,refresh,count,totalCol=34) {
  const requests=[];
  const area=(row,col,end)=>({sheetId,startRowIndex:row,endRowIndex:row+1,startColumnIndex:col,endColumnIndex:end});
  const touched=new Set();
  for(const {row,col,value} of result.writes) {
    const range=area(row,col,col+1);
    touched.add(row);
    if(col && col<totalCol) requests.push({setDataValidation:{range}});
    const cell=value===null?{}:{userEnteredValue:col===totalCol?{formulaValue:value}:col?{numberValue:value}:{stringValue:value}};
    requests.push({updateCells:{range,rows:[{values:[cell]}],fields:'userEnteredValue'}});
  }
  for(const {row,limit,daily} of result.validations) {
    if(!refresh && !touched.has(row)) continue;
    const hint='Оформите через приложение Bar Manager. Добавьте комментарий или прикрепите фото.';
    const manual={condition:{type:'CUSTOM_FORMULA',values:[{userEnteredValue:'=1=0'}]},strict:true,inputMessage:hint};
    const rule=daily?{condition:{type:'NUMBER_BETWEEN',values:[{userEnteredValue:'0'},
      {userEnteredValue:String(limit ?? 1000000).replace('.',',')}]},strict:true,
      inputMessage:(limit==null?'Введите количество от 0 до 1 000 000.':'Порог '+String(limit).replace('.',',')+'. Выше порога оформите списание через приложение Bar Manager. Добавьте комментарий или прикрепите фото.')}:manual;
    if(through) requests.push({setDataValidation:{range:area(row,3,3+through),rule}});
    if(through<count) requests.push({setDataValidation:{range:area(row,3+through,3+count),rule:{...manual,inputMessage:'Будущая дата закрыта.'}}});
  }
  return requests;
}
// The active operational period is separate from the calendar month. The future
// archive/rollover operation will update these properties after taking a snapshot.
function activeWriteoffPeriod(start,end) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||
    start<'2026-12-01'||start>end) throw Error('Некорректный период списаний');
  const first=new Date(start+'T00:00:00Z'), last=new Date(end+'T00:00:00Z');
  if(!Number.isFinite(first.getTime())||!Number.isFinite(last.getTime())||
    first.toISOString().slice(0,10)!==start||last.toISOString().slice(0,10)!==end)
    throw Error('Некорректная дата');
  const dates=[];
  for(let n=first.getTime();n<=last.getTime();n+=86400000) {
    dates.push(new Date(n).toISOString().slice(0,10));
    if(dates.length>62) throw Error('Период больше 62 дней');
  }
  return {dates,start,end};
}
function activeWriteoffSpec(props) {
  const start=props.getProperty('WRITEOFF_PERIOD_START')||'2026-12-28';
  const end=props.getProperty('WRITEOFF_PERIOD_END')||'2027-01-31';
  return activeWriteoffPeriod(start,end);
}
function periodExchange(tab,rows,spec,today,call=exchange) {
  const months=[...new Set(spec.dates.map(date=>date.slice(0,7)))];
  const replies={};
  for(const month of months) {
    const incoming=rows.filter(row=>spec.dates[row.day_no-1]?.slice(0,7)===month)
      .map(row=>({...row,day_no:Number(spec.dates[row.day_no-1].slice(-2))}));
    replies[month]=call(tab,incoming,month==='2026-12'?undefined:month);
  }
  const last=replies[months.at(-1)];
  const db={rules:last.rules,days:{},removed:{},through:0,imported:0};
  for(const reply of Object.values(replies)) db.imported+=reply.imported||0;
  for(let i=0;i<spec.dates.length;i++) {
    const date=spec.dates[i], month=date.slice(0,7), day=Number(date.slice(-2)), reply=replies[month];
    if(date>today) break;
    if(day>reply.through) throw Error('Смена даты, повторите синхронизацию');
    db.through++;
    if(reply.days[day]) db.days[i+1]=reply.days[day];
    for(const k of Object.keys(last.rules)) if(reply.removed[day+':'+k]) db.removed[(i+1)+':'+k]=true;
  }
  return db;
}
function runExchange(apply) {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000)) return;
  const failures=[];
  try {
    const meta=Sheets.Spreadsheets.get(BOOK,{fields:'properties(title,locale),sheets(properties(title,sheetId))'});
    if(meta.properties.locale!=='ru_RU')
      throw Error('Проверьте месяц и локаль');
    const now=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd-HH');
    const current=now.slice(0,7);
    const props=PropertiesService.getScriptProperties();
    if(apply && props.getProperty('EXPORT_ENABLED')==='1' && recoverExport(props)) return;
    const previous=shiftMonth(current,-1);
    const catchup=props.getProperty('lastCatchup')!==now;
    const spec=activeWriteoffSpec(props), today=now.slice(0,10);
    // Keep the last closed period readable but do not import after the next
    // calendar month; a new period is selected by the administrator.
    if(today>=spec.start && today<=shiftMonth(spec.end.slice(0,7),1)+'-01') for(const tab of Object.keys(TABS)) {
      try {
        if(!meta.sheets.some(s=>s.properties.title===tab && s.properties.sheetId===TABS[tab]))
          throw Error('Лист заменён');
        const grid=readGrid(tab,spec);
        let db=periodExchange(tab,[],spec,today);
        const blocked=reviewRows(tab,grid,db,spec,props,apply);
        let result=plan(tab,grid,db,spec,blocked);
        if(apply && result.imports.length) {
          if(JSON.stringify(readGrid(tab,spec))!==JSON.stringify(grid)) throw Error('Таблица изменилась');
          db=periodExchange(tab,result.imports,spec,today);
          result=plan(tab,grid,db,spec,blocked);
          if(result.imports.length) throw Error('Не все позиции приняты');
        }
        if(apply) applyPlan(tab,grid,result,db.through,spec);
        console.log(JSON.stringify({tab,apply,imports:apply?db.imported:result.imports.length,
          changes:result.writes.length,issues:result.issues}));
      } catch(e) {
        console.error(tab+' '+e.message);
        failures.push(tab);
      }
    }
    for(const month of [current,shiftMonth(current,1),previous]) {
      if(month<'2027-01' || (month!==current && !catchup)) continue;
      try { monthlySheet(meta,month,apply); }
      catch(e) { console.error(month+' '+e.message); failures.push(month); }
    }
    if(apply && !failures.length && catchup) props.setProperty('lastCatchup',now);
    if(apply && !failures.length && props.getProperty('EXPORT_ENABLED')==='1') processExport(spec,props);
    if(failures.length) throw Error('Проверьте журнал: '+failures.join(', '));
  } finally { lock.releaseLock(); }
}
function previewWriteoffs(){runExchange(false);}
function syncWriteoffs(){runExchange(true);}
function installWriteoffs(){
  previewWriteoffs();
  if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='syncWriteoffs'))
    ScriptApp.newTrigger('syncWriteoffs').timeBased().everyMinutes(5).create();
  syncWriteoffs();
}
function stopWriteoffs(){
  for(const t of ScriptApp.getProjectTriggers()) if(t.getHandlerFunction()==='syncWriteoffs') ScriptApp.deleteTrigger(t);
}

function shiftMonth(month,offset) {
  const [year,m]=month.split('-').map(Number);
  return new Date(Date.UTC(year,m-1+offset,1)).toISOString().slice(0,7);
}
function period(month) {
  const [year,m]=month.split('-').map(Number);
  const names='Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(' ');
  return {title:names[m-1]+' '+year,sheetId:2000000+year*100+m,count:new Date(Date.UTC(year,m,0)).getUTCDate()};
}
function monthRows(data) {
  const blocks={};
  for(const [tab,db] of Object.entries(data)) {
    blocks[tab]=Object.entries(db.rules)
      .filter(([k,r])=>r.daily || Object.values(db.days).some(a=>a.values[k]!=null))
      .sort((a,b)=>a[1].sort-b[1].sort || a[1].name.localeCompare(b[1].name,'ru'))
      .map(([k,r])=>({id:tab+'|'+k,tab,k,r}));
  }
  return blocks;
}
function cellOf(v) {
  return v==null?{}:{userEnteredValue:typeof v==='number'?{numberValue:v}:{stringValue:String(v)}};
}
function itemLine(item,row,count) {
  const {name,unit,limit}=item.r;
  const values=[name,unit,limit,...Array(31).fill(null),null,item.id].map(cellOf);
  const end=['AE','AF','AG','AH'][count-28];
  values[34]={userEnteredValue:{formulaValue:'=SUM(D'+row+':'+end+row+')'},userEnteredFormat:{textFormat:{bold:true}}};
  return {values};
}
function band(values,top) {
  const backgroundColor=top?{red:0.14,green:0.18,blue:0.24}:{red:0.68,green:0.04,blue:0.12};
  return {values:values.map(v=>({...cellOf(v),userEnteredFormat:{backgroundColor,
    textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}}}))};
}
function dimension(sheetId,startIndex,endIndex,properties,dimension='COLUMNS') {
  return {updateDimensionProperties:{range:{sheetId,dimension,startIndex,endIndex},properties,fields:Object.keys(properties).join(',')}};
}
function newMonth(spec,blocks) {
  const {sheetId,title,count}=spec;
  const days=Array.from({length:31},(_,i)=>i<count?i+1:null);
  const rows=[band(['Позиция','Ед.','Порог',...days,'Итого','ID'],true)];
  for(const [tab,items] of Object.entries(blocks)) {
    rows.push(band([tab,...Array(34).fill(null),tab+'|'],false));
    for(const item of items) rows.push(itemLine(item,rows.length+1,count));
  }
  const requests=[
    {addSheet:{properties:{sheetId,title,gridProperties:{rowCount:rows.length+10,columnCount:36,frozenRowCount:1,frozenColumnCount:3}}}},
    {updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},rows,fields:'userEnteredValue,userEnteredFormat'}},
    dimension(sheetId,0,1,{pixelSize:360}),dimension(sheetId,1,34,{pixelSize:62}),
    dimension(sheetId,35,36,{hiddenByUser:true}),
    {addConditionalFormatRule:{index:0,rule:{ranges:[{sheetId,startRowIndex:1,startColumnIndex:3,endColumnIndex:3+count}],
      booleanRule:{condition:{type:'CUSTOM_FORMULA',values:[{userEnteredValue:'=AND(ISNUMBER($C2);D2>$C2)'}]},
        format:{backgroundColor:{red:1,green:0.82,blue:0.74}}}}}}
  ];
  if(count<31) requests.push(dimension(sheetId,3+count,34,{hiddenByUser:true}));
  // Closed until the first successful date check, including the first day of a month.
  requests.push({setDataValidation:{range:{sheetId,startRowIndex:1,startColumnIndex:3,endColumnIndex:34},
    rule:{condition:{type:'CUSTOM_FORMULA',values:[{userEnteredValue:'=1=0'}]},strict:true,inputMessage:'Будущая дата закрыта.'}}});
  return requests;
}
function monthlyPlan(spec,grid,data,blocks) {
  const {count,sheetId}=spec;
  if(grid[0]?.[35]!=='ID'||!Array.from({length:count},(_,i)=>grid[0][3+i]===i+1).every(Boolean))
    throw Error('Проверьте шапку '+spec.title);
  const known=new Map(), ends={}, structural=[], imports={}, result={writes:[],validations:[],issues:[]};
  let tab='';
  for(let row=1;row<grid.length;row++) {
    const id=grid[row][35];
    if(!id || known.has(id)) throw Error('Проверьте ID строки '+(row+1));
    known.set(id,row);
    if(id.endsWith('|')) {
      tab=id.slice(0,-1);
      if(!Object.hasOwnProperty.call(blocks,tab)||grid[row][0]!==tab) throw Error('Проверьте ресторан');
    } else if(!tab||!id.startsWith(tab+'|')) throw Error('Проверьте порядок строк');
    ends[tab]=row+1;
  }
  const active=new Set();
  for(const [name,items] of Object.entries(blocks)) {
    if(!ends[name]) throw Error('Нет раздела '+name);
    imports[name]=[];
    const missing=[];
    for(const item of items) {
      const row=known.get(item.id);
      if(row===undefined) {missing.push(item);continue;}
      active.add(item.id);
      const r=item.r, labels=[r.name,r.unit||'',r.limit??''];
      if(labels.some((v,i)=>(grid[row][i]??'')!==v)) {
        structural.push({updateCells:{start:{sheetId,rowIndex:row,columnIndex:0},rows:[{values:labels.map(cellOf)}],fields:'userEnteredValue'}});
        if(grid[row][0]==='Скрыто') structural.push(dimension(sheetId,row,row+1,{hiddenByUser:false},'ROWS'));
        continue;
      }
      reconcile(grid,data[name],row,item.k,r,{...result,imports:imports[name]});
    }
    if(missing.length) {
      const startIndex=ends[name];
      // One insertion per pass avoids shifting indices of other restaurants.
      return {structural:[{insertDimension:{range:{sheetId,dimension:'ROWS',startIndex,endIndex:startIndex+missing.length},inheritFromBefore:true}},
        {updateCells:{start:{sheetId,rowIndex:startIndex,columnIndex:0},
          rows:missing.map((item,i)=>itemLine(item,startIndex+i+1,count)),fields:'userEnteredValue,userEnteredFormat'}}]};
    }
  }
  for(const [id,row] of known) {
    if(id.endsWith('|')||active.has(id)||grid[row][0]==='Скрыто') continue;
    structural.push({updateCells:{start:{sheetId,rowIndex:row,columnIndex:0},rows:[{values:['Скрыто',null,null].map(cellOf)}],fields:'userEnteredValue'}},
      dimension(sheetId,row,row+1,{hiddenByUser:true},'ROWS'));
  }
  return {structural,imports,result};
}

function monthlySheet(meta,month,apply) {
  const spec=period(month), {sheetId,title,count}=spec;
  const found=meta.sheets.find(s=>s.properties.title===title||s.properties.sheetId===sheetId);
  if(found && (found.properties.title!==title||found.properties.sheetId!==sheetId)) throw Error('Лист заменён');
  const data={};
  for(const tab of Object.keys(TABS)) data[tab]=exchange(tab,[],month);
  const through=Object.values(data)[0].through;
  if(Object.values(data).some(db=>db.through!==through)) throw Error('Смена даты');
  const blocks=monthRows(data);
  const read=()=>Sheets.Spreadsheets.Values.get(BOOK,"'"+title+"'!A1:AJ",{valueRenderOption:'FORMULA'}).values||[];
  const props=PropertiesService.getScriptProperties(), prop='calendar_'+month;
  if(!found) {
    console.log('Новый лист '+title);
    if(!apply) return;
    Sheets.Spreadsheets.batchUpdate({requests:newMonth(spec,blocks)},BOOK);
    props.deleteProperty(prop);
    if(!through) return;
  }
  for(let pass=0;pass<12;pass++) {
    const grid=read();
    const check=()=>{if(JSON.stringify(read())!==JSON.stringify(grid)) throw Error('Таблица изменилась');};
    const {structural,imports,result}=monthlyPlan(spec,grid,data,blocks);
    if(structural.length) {
      if(!apply) {console.log(title+' обновление строк');return;}
      check();
      Sheets.Spreadsheets.batchUpdate({requests:structural},BOOK);
      props.deleteProperty(prop);
      continue;
    }
    const incoming=Object.entries(imports).filter(([,rows])=>rows.length);
    console.log(JSON.stringify({title,apply,changes:result.writes.length,issues:result.issues,imports:incoming.map(([tab,rows])=>[tab,rows.length])}));
    if(!apply) return;
    if(incoming.length) {
      if(pass>8) throw Error('Не все позиции приняты');
      check();
      for(const [tab,rows] of incoming) data[tab]=exchange(tab,rows,month);
      continue;
    }
    const stamp=JSON.stringify([through,result.validations.map(v=>[v.row,v.limit,v.daily])]);
    const refresh=props.getProperty(prop)!==stamp;
    const requests=cellChanges(sheetId,result,through,refresh,count);
    if(requests.length) {
      check();
      Sheets.Spreadsheets.batchUpdate({requests},BOOK);
      if(refresh && stamp.length<8500) props.setProperty(prop,stamp);
    }
    return;
  }
  throw Error('Повторите синхронизацию');
}


function exportRPC(p_action,p_id=null,p_value=null,p_hash=null) {
  return exchange(null,null,null,{p_action,p_id,p_value,p_hash});
}
function exportGrid(id,tab,count) {
  return Sheets.Spreadsheets.Values.get(id,"'"+tab+"'!A1:"+columnLetter(4+count),{valueRenderOption:'FORMULA'}).values||[];
}
function exportSlice(grid,offset,count) {
  const result=grid.map(row=>Array.from({length:3+count},(_,i)=>row[i<3?i:i+offset]??''));
  while(result.length && result[result.length-1].every(v=>v==='')) result.pop();
  return result;
}
function exportHash(data) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(data)));
}
function exportRangeRequests(sheetId,grid,size,offset,count) {
  if(offset<0||count<1||offset+count>size) throw Error('Диапазон вне отчёта');
  const req=[];
  const cut=(startIndex,endIndex)=>req.push({deleteDimension:{range:{sheetId,dimension:'COLUMNS',startIndex,endIndex}}});
  if(offset+count<size) cut(3+offset+count,3+size);
  if(offset) cut(3,3+offset);
  grid.forEach((row,i)=>{
    if(i<2||!row[3+size]) return;
    const n=i+1;
    if(!new RegExp('^=SUM\\([A-Z]+'+n+':[A-Z]+'+n+'\\)$','i').test(row[3+size])) throw Error('Проверьте итог строки '+n);
    req.push({updateCells:{start:{sheetId,rowIndex:i,columnIndex:3+count},rows:[{values:[{userEnteredValue:{
      formulaValue:'=SUM(D'+n+':'+columnLetter(count+3)+n+')'}}]}],fields:'userEnteredValue'}});
  });
  return req;
}
function makeExport(j,grids,size,offset,count) {
  const title='Списания '+j.first_day+' — '+j.last_day;
  const book=Sheets.Spreadsheets.create({properties:{title,locale:'ru_RU',timeZone:'Europe/Moscow'}});
  const id=book.spreadsheetId,requests=[];
  for(const [tab,source] of Object.entries(TABS)){
    const sheetId=Sheets.Spreadsheets.Sheets.copyTo({destinationSpreadsheetId:id},BOOK,source).sheetId;
    requests.push({updateSheetProperties:{properties:{sheetId,title:tab},fields:'title'}},
      ...exportRangeRequests(sheetId,grids[tab],size,offset,count));
  }
  requests.push({deleteSheet:{sheetId:book.sheets[0].properties.sheetId}});
  Sheets.Spreadsheets.batchUpdate({requests},id);
  verifyExport(id,grids,offset,count);
  return id;
}
function verifyExport(id,grids,offset,count){
  for(const tab of Object.keys(TABS)){
    const a=exportSlice(exportGrid(id,tab,count),0,count);
    const b=exportSlice(grids[tab],offset,count);
    if(exportHash(a)!==exportHash(b)) throw Error('Проверьте копию: '+tab);
  }
}
function nextWriteoffPeriod(j) {
  const first=new Date(j.last_day+'T00:00:00Z');
  first.setUTCDate(first.getUTCDate()+1);
  const end=j.last_day<j.source_end?j.source_end:
    new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).toISOString().slice(0,10);
  return activeWriteoffPeriod(first.toISOString().slice(0,10),end);
}
function exportApplied(id) {
  const m=Sheets.Spreadsheets.get(BOOK,{fields:'developerMetadata(metadataKey,metadataValue)'});
  return (m.developerMetadata||[]).some(x=>x.metadataKey==='writeoff_close'&&x.metadataValue===id);
}
function finishExport(j,props){
  const next=nextWriteoffPeriod(j);
  props.setProperties({WRITEOFF_PERIOD_START:next.start,WRITEOFF_PERIOD_END:next.end});
  exportRPC('finish',j.id);
}
function recoverExport(props){
  const j=exportRPC('read');
  if(j.state!=='applying') return false;
  if(exportApplied(j.id)) finishExport(j,props);
  else exportRPC('abort',j.id,'Смена периода не выполнена. Повторите выгрузку.');
  return true;
}
function processExport(spec,props){
  const j=exportRPC('read');
  if(!['queued','closing'].includes(j.state)) return;
  let prepared=false;
  try {
    if(j.source_start!==spec.start||j.source_end!==spec.end) throw Error('Период изменился');
    const size=spec.dates.length,offset=spec.dates.indexOf(j.first_day),count=spec.dates.indexOf(j.last_day)-offset+1;
    const read=()=>Object.fromEntries(Object.keys(TABS).map(tab=>[tab,exportGrid(BOOK,tab,size)]));
    const grids=read(),hash=j.current_rev+':'+exportHash(grids);
    for(const [tab,g] of Object.entries(grids)){
      if(!spec.dates.every((d,i)=>Number(g[1][3+i])===Number(d.slice(-2)))||g[1][3+size]!=='Итого:') throw Error('Проверьте даты '+tab);
    }
    if(j.state==='queued'){
      const id=makeExport(j,grids,size,offset,count);
      if(exportHash(read())!==exportHash(grids)) throw Error('Листы изменились');
      exportRPC('ready',j.id,id,hash);
      return;
    }
    if(offset!==0||hash!==j.digest) throw Error('После скачивания данные изменились');
    verifyExport(j.file_id,grids,offset,count);
    const next=nextWriteoffPeriod(j),requests=[];
    for(const [tab,sheetId] of Object.entries(TABS)){
      const grid=grids[tab];
      const review=JSON.parse(props.getProperty('writeoff_review_'+sheetId)||'[]');
      if(grid.slice(2).some(row=>review.includes(normalized(row[0]))&&row.slice(3,3+count).some(x=>x!==''&&x!=null)))
        throw Error('Ручная проверка: '+tab);
      if(count<size) requests.push(...exportRangeRequests(sheetId,grid,size,count,size-count));
      else {
        const len=next.dates.length;
        if(len>size) requests.push({insertDimension:{range:{sheetId,dimension:'COLUMNS',startIndex:3+size,endIndex:3+len},inheritFromBefore:true}});
        if(len<size) requests.push({deleteDimension:{range:{sheetId,dimension:'COLUMNS',startIndex:3+len,endIndex:3+size}}});
        requests.push({updateCells:{start:{sheetId,rowIndex:1,columnIndex:3},rows:[{values:next.dates.map(d=>({userEnteredValue:{numberValue:Number(d.slice(-2))}}))}],fields:'userEnteredValue'}},
          {updateCells:{range:{sheetId,startRowIndex:2,startColumnIndex:3,endColumnIndex:3+len},rows:[],fields:'userEnteredValue,note,dataValidation'}});
        requests.push(...exportRangeRequests(sheetId,grid,size,0,size).map(r=>{
          const u=r.updateCells,n=u.start.rowIndex+1;
          u.start.columnIndex=len+3;
          u.rows[0].values[0].userEnteredValue.formulaValue='=SUM(D'+n+':'+columnLetter(len+3)+n+')';
          return r;
        }));
      }
    }
    const names='Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(' ');
    requests.push({updateSpreadsheetProperties:{properties:{title:'Списания Бар '+names[Number(next.end.slice(5,7))-1]+' '+next.end.slice(0,4)},fields:'title'}},
      {createDeveloperMetadata:{developerMetadata:{metadataKey:'writeoff_close',metadataValue:j.id,location:{spreadsheet:true},visibility:'DOCUMENT'}}});
    exportRPC('prepare',j.id,null,hash);
    prepared=true;
    if(exportHash(read())!==exportHash(grids)) throw Error('Листы изменились');
    Sheets.Spreadsheets.batchUpdate({requests},BOOK);
    finishExport(j,props);
  } catch(e) {
    if(!prepared) exportRPC('fail',j.id,/^(Ручная проверка|Проверьте |После скачивания|Листы изменились)/.test(e.message)?e.message:'Не удалось проверить таблицу. Повторите выгрузку.');
    throw e;
  }
}

// Run once as the existing trigger owner. Never closes a period.
function enableWriteoffExport() {
  const props=PropertiesService.getScriptProperties();
  const spec=activeWriteoffSpec(props);
  const job=exportRPC('read');
  if(!job || job.state) throw Error('Проверьте очередь выгрузок');
  const grids=Object.fromEntries(Object.keys(TABS).map(t=>[t,exportGrid(BOOK,t,spec.dates.length)]));
  const file=makeExport({first_day:spec.start,last_day:spec.start},grids,spec.dates.length,0,1);
  props.setProperty('EXPORT_ENABLED','1');
  console.log('Проверена выгрузка за один день: '+file);
}
