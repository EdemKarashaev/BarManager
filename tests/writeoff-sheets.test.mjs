import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../scripts/google-sheets/writeoffs.gs',import.meta.url),'utf8');
const {plan,activeWriteoffPeriod}=vm.runInNewContext(source+'\n({plan,activeWriteoffPeriod})');
const spec=activeWriteoffPeriod('2026-12-01','2026-12-31');
const head=['',null,null,...spec.dates.map(date=>Number(date.slice(-2))),'Итого:'];
const db={rules:{milk:{name:'Молоко',daily:true,limit:0.2}},days:{},removed:{},through:4};
const run=(row,args={})=>plan('Васька',[[],head,[' молоко ',null,null,...row]],{...db,...args},spec);
test('limit inclusive, future, invalid, formula and excess excluded',()=>{
  const r=run(['0,2',0.21,-1,'=1']);
  assert.equal(run([0.1,'','','',0.1]).imports.length,0);
  assert.equal(r.imports.length,1);
  assert.equal(r.imports[0].q,0.2);
  assert.equal(r.issues.length,3);
  assert.equal(run([1],{rules:{milk:{name:'Молоко',daily:false,limit:null}}}).imports.length,0);
});
test('application wins, including zero and authorized excess, and rerun is idempotent',()=>{
  const days={1:{status:'approved',values:{milk:0}},2:{status:'pending',values:{milk:2}}};
  const r=run([0.1,0.2],{days});
  assert.equal(r.imports.length,0);
  assert.equal(JSON.stringify(r.writes.map(w=>w.value)),'[0,2]');
  assert.equal(run([0,2],{days}).writes.length,0);
});
test('draft, empty and approved days protected, removed items stay removed',()=>{
  const r=run([0.1,0.1,0.1,0.1],{days:{1:{status:'draft'},2:{status:'approved',values:{}},3:{empty:true,values:{}}},removed:{'4:milk':true}});
  assert.equal(r.imports.length,0);
  assert.equal(r.writes.length,1);
  assert.equal(r.writes[0].value,null);
});
test('exclude Happy, duplicates and shifted dates',()=>{
  assert.throws(()=>plan('Хэппи',[[],head],db,spec));
  assert.throws(()=>plan('ЮЗ',[[],[]],db,spec));
  const result=plan('ЮЗ',[[],head,['Молоко',null,null,0.2],['молоко']],db,spec);
  assert.equal(result.imports.length,0);
  assert.equal(result.writes.length,0);
});
test('new application item creates its own row, total and original date',()=>{
  const r=plan('ЮЗ',[[],head,['Другие списания:']],{...db,days:{3:{status:'pending',values:{milk:1}}}},spec);
  assert.equal(r.writes[0].row,3);
  assert.equal(r.writes[1].value,'=SUM(D4:AH4)');
  assert.equal(r.writes[2].col,5);
});

const monthly=vm.runInNewContext(source+'\n({period,shiftMonth,newMonth,monthRows,monthlyPlan,cellChanges})');
test('January rollover and actual days in February',()=>{
  assert.equal(monthly.shiftMonth('2026-12',1),'2027-01');
  assert.equal(monthly.shiftMonth('2027-01',-1),'2026-12');
  assert.equal(monthly.period('2027-01').title,'Январь 2027');
  assert.equal(monthly.period('2027-02').count,28);
  assert.equal(monthly.period('2028-02').count,29);
});
test('one sheet separates locations and ignores future entries, even with identical items',()=>{
  const data={'Васька':{...db,through:0},'Победа':{...db,through:0}};
  const spec=monthly.period('2027-02'), blocks=monthly.monthRows(data);
  const requests=monthly.newMonth(spec,blocks);
  const grid=requests[1].updateCells.rows.map(row=>row.values.map(c=>Object.values(c.userEnteredValue??{})[0]??''));
  assert.equal(grid[2][34],'=SUM(D3:AE3)');
  assert.equal(grid[4][35],'Победа|milk');
  assert.equal(requests.at(-1).setDataValidation.rule.strict,true);
  grid[2][3]=0.1;
  grid[4][3]=0.21;
  const read=()=>monthly.monthlyPlan(spec,grid,data,blocks);
  assert.equal(read().imports.Васька.length,0);
  assert.equal(read().structural.length,0);
  data.Васька.through=data.Победа.through=1;
  assert.equal(read().imports.Васька.length,1);
  assert.equal(read().imports.Победа.length,0);
  data.Васька.days={1:{status:'approved',values:{milk:0.2}}};
  assert.equal(read().result.writes[0].row,2);
  assert.equal(read().imports.Васька.length,0);
  grid[4][35]=grid[2][35];
  assert.throws(read);
});
