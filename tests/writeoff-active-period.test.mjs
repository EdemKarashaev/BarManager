import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const script=readFileSync(new URL('../scripts/google-sheets/writeoffs.gs',import.meta.url),'utf8');
const ctx=vm.createContext({});
vm.runInContext(script,ctx);
const json=x=>JSON.parse(JSON.stringify(x));
const spec=ctx.activeWriteoffPeriod('2026-12-28','2027-01-31');
test('the operational period has 35 unique dates and exact boundaries',()=>{
  assert.equal(spec.dates.length,35);
  assert.deepEqual(json(spec.dates.slice(0,5)),['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01']);
  assert.equal(spec.dates.at(-1),'2027-01-31');
  assert.equal(ctx.columnLetter(39),'AM');
  assert.throws(()=>ctx.activeWriteoffPeriod('2027-02-30','2027-03-01'));
  assert.throws(()=>ctx.activeWriteoffPeriod('2027-01-01','2027-04-01'));
});
test('December 28 and January 28 use different API calendar dates',()=>{
  let calls=[];
  const rule={name:'Товар',limit:5,daily:true};
  const mock=(tab,rows,month)=>{
    calls.push({tab,rows:json(rows),month});
    return {rules:{a:rule},through:31,days:{28:{status:'approved',values:{a:month?4:1}}},removed:{'28:a':true},imported:rows.length};
  };
  const db=ctx.periodExchange('Озерки',[{k:'a',day_no:1,q:1},{k:'a',day_no:32,q:4}],spec,'2027-01-31',mock);
  assert.equal(calls[0].month,undefined);
  assert.equal(calls[0].rows[0].day_no,28);
  assert.equal(calls[1].month,'2027-01');
  assert.equal(calls[1].rows[0].day_no,28);
  assert.equal(db.days[1].values.a,1);
  assert.equal(db.days[32].values.a,4);
  assert.equal(db.removed['1:a'],true);
  assert.equal(db.removed['32:a'],true);
  assert.equal(db.through,35);
});
test('only dates through today are writable, template totals include December',()=>{
  const header=['Пиво','','',...spec.dates.map(d=>Number(d.slice(-2))),'Итого:'];
  const row=Array(39).fill('');
  row[0]='Товар'; row[3]=2; row[38]='=SUM(H3:AL3)';
  const db={rules:{a:{name:'Товар',limit:5,daily:true}},days:{},removed:{},through:1};
  const result=ctx.plan('Озерки',[['Отчетный месяц:'],header,row],db,spec);
  assert.deepEqual(json(result.imports),[{k:'a',day_no:1,q:2,label:'Товар'}]);
  assert.ok(result.writes.some(w=>w.col===38&&w.value==='=SUM(D3:AL3)'));
  const requests=ctx.cellChanges(123,result,1,true,35,38);
  assert.ok(requests.some(r=>r.updateCells?.rows[0].values[0].userEnteredValue?.formulaValue==='=SUM(D3:AL3)'));
  assert.ok(requests.some(r=>r.setDataValidation?.range.startColumnIndex===4&&r.setDataValidation.range.endColumnIndex===38));
  row[4]=3;
  const frozen=ctx.plan('Озерки',[[],header,row],db,spec);
  assert.equal(frozen.imports.length,0);
  assert.equal(frozen.writes.length,0);
  assert.ok(frozen.issues.some(v=>v.includes('Ручная проверка')));
  assert.throws(()=>ctx.plan('Озерки',[[],['Пиво','','',1],row],db,spec));
});

test('review rows stay excluded after future day arrives',()=>{
 const props={v:null,getProperty(){return this.v},setProperty(_,v){this.v=v}};
 const header=['Пиво','','',...spec.dates.map(d=>Number(d.slice(-2))),'Итого:'];
 const row=Array(39).fill(''); row[0]='Мандарин'; row[10]=0.05;
 const db={rules:{a:{name:'Мандарин',limit:5,daily:true}},days:{},removed:{},through:1};
 const grid=[[],header,row];
 const blocked=ctx.reviewRows('Площадь',grid,db,spec,props,true);
 assert.ok(blocked.has('мандарин'));
 db.through=35;
 const stillBlocked=ctx.reviewRows('Площадь',grid,db,spec,props,true);
 assert.equal(ctx.plan('Площадь',grid,db,spec,stillBlocked).imports.length,0);
});
