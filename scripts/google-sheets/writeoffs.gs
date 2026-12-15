// Standalone private Apps Script. Enable the Google Sheets advanced service.
const BOOK = '1XpEMWM_ic2eEruqCYpYloklPLsdsakChW6WQooe0lwY';
const TABS = {"Озерки":924390137,"Васька":196829976,"Восход":325246496,"Фьюче":0,"Площадь":2030720532,"ЮЗ":1752651324,"Победа":1664528142};
const endpoint = 'https://cdiunbffdbyzmmthehic.supabase.co/rest/v1/rpc/bm_sheet_dec26';

function exchange(tab, rows) {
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
  const res = UrlFetchApp.fetch(endpoint, {
    method:'post', contentType:'application/json', headers:{apikey:api,Authorization:'Bearer '+token},
    payload:JSON.stringify({p_tab:tab,p_rows:rows}),muteHttpExceptions:true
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
function plan(tab, grid, db) {
  if (!Object.prototype.hasOwnProperty.call(TABS,tab) ||
      !Array.from({length:31},(_,i)=>Number(grid[1][i+3])===i+1).every(Boolean))
    throw Error('Проверьте лист и даты');
  const names = new Map(), keys = new Map();
  const issues=[], imports=[], writes=[], validations=[];
  function index(map,label,id) {
    const n=normalized(label);
    if(n) map.set(n,map.has(n)?null:id);
  }
  grid.forEach((row,i)=>index(names,row[0],i));
  Object.keys(db.rules).forEach(k=>index(keys,db.rules[k].name,k));
  let next=grid.length;
  while(next>2 && !grid[next-1].slice(0,34).some(v=>v!=='' && v!=null)) next--;
  for (const [k,r] of Object.entries(db.rules)) {
    const n=normalized(r.name);
    let row=names.get(n);
    const oldName = n==='вино хаус(все коробки и весь адагум))' && ['t:8','t:9'].includes(k)
      ? 'вино хаус(альма, цвайгельт, пэт)' : n==='вино безалкогольное пино гри' && k==='t:7' ? 'вино б/а' : '';
    if(row===undefined && oldName && !keys.has(oldName) && names.has(oldName)){
      row=names.get(oldName);
      keys.set(oldName,k);
    }
    if(!n || keys.get(n)!==k || row===null || row<2) {issues.push('Неоднозначная строка '+r.name); continue;}
    if(row===undefined) {
      if(!Object.values(db.days).some(a=>a.values[k]!=null)) continue;
      row=next++;
      writes.push({row,col:0,value:r.name});
      if(!grid[row]?.[34]) writes.push({row,col:34,value:'=SUM(D'+(row+1)+':AH'+(row+1)+')'});
    }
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
  grid.forEach((row,i)=>{
    if(i>1 && !keys.has(normalized(row[0])) && row.slice(3,3+db.through).some(c=>c!=='' && c!=null))
      issues.push('Нет точного совпадения в приложении, строка '+(i+1));
  });
  return {imports,writes,validations,issues};
}

function readGrid(tab) {
  const rows=Sheets.Spreadsheets.Values.get(BOOK,"'"+tab+"'!A1:AI",{valueRenderOption:'FORMULA'}).values || [];
  if(rows.length<3 || rows.length>800) throw Error('Неожиданный размер листа');
  return rows;
}
function applyPlan(tab, before, result, through) {
  const sheetId=TABS[tab], requests=[];
  const area=(row,col,end)=>({sheetId,startRowIndex:row,endRowIndex:row+1,startColumnIndex:col,endColumnIndex:end});
  const touched=new Set();
  for(const {row,col,value} of result.writes) {
    const range=area(row,col,col+1);
    touched.add(row);
    if(col && col<34) requests.push({setDataValidation:{range}});
    const cell=value===null?{}:{userEnteredValue:col===34?{formulaValue:value}:col?{numberValue:value}:{stringValue:value}};
    requests.push({updateCells:{range,rows:[{values:[cell]}],fields:'userEnteredValue'}});
  }
  const store=PropertiesService.getScriptProperties(), prop='limits_'+sheetId;
  const stamp=JSON.stringify([through,result.validations]);
  const refresh=store.getProperty(prop)!==stamp;
  for(const {row,limit,daily} of result.validations) {
    if(!refresh && !touched.has(row)) continue;
    const hint='Оформите через приложение Bar Manager. Добавьте комментарий или прикрепите фото.';
    const manual={condition:{type:'CUSTOM_FORMULA',values:[{userEnteredValue:'=1=0'}]},strict:true,inputMessage:hint};
    const rule=daily?{condition:{type:'NUMBER_BETWEEN',values:[{userEnteredValue:'0'},
      {userEnteredValue:String(limit ?? 1000000).replace('.',',')}]},strict:true,
      inputMessage:(limit==null?'Введите количество от 0 до 1 000 000.':'Порог '+String(limit).replace('.',',')+'. Выше порога оформите списание через приложение Bar Manager. Добавьте комментарий или прикрепите фото.')}:manual;
    if(through) requests.push({setDataValidation:{range:area(row,3,3+through),rule}});
    if(through<31) requests.push({setDataValidation:{range:area(row,3+through,34),rule:{...manual,inputMessage:'Будущая дата закрыта.'}}});
  }
  if(!requests.length) return;
  if(JSON.stringify(readGrid(tab))!==JSON.stringify(before)) throw Error('Лист изменился, повтор через 5 минут');
  Sheets.Spreadsheets.batchUpdate({requests},BOOK);
  if(refresh) store.setProperty(prop,stamp);
}
function runExchange(apply) {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000)) return;
  const failures=[];
  try {
    const meta=Sheets.Spreadsheets.get(BOOK,{fields:'properties(title,locale),sheets(properties(title,sheetId))'});
    if(meta.properties.title!=='Списания Бар Декабрь'||meta.properties.locale!=='ru_RU')
      throw Error('Проверьте месяц и локаль');
    for(const tab of Object.keys(TABS)) {
      try {
        if(!meta.sheets.some(s=>s.properties.title===tab && s.properties.sheetId===TABS[tab]))
          throw Error('Лист заменён');
        const grid=readGrid(tab);
        let db=exchange(tab,[]);
        let result=plan(tab,grid,db);
        if(apply && result.imports.length) {
          if(JSON.stringify(readGrid(tab))!==JSON.stringify(grid)) throw Error('Таблица изменилась');
          db=exchange(tab,result.imports);
          result=plan(tab,grid,db);
          if(result.imports.length) throw Error('Не все позиции приняты');
        }
        if(apply) applyPlan(tab,grid,result,db.through);
        console.log(JSON.stringify({tab,apply,imports:apply?db.imported:result.imports.length,
          changes:result.writes.length,issues:result.issues}));
      } catch(e) {
        console.error(tab+' '+e.message);
        failures.push(tab);
      }
    }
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
