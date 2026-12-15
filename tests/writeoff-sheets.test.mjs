import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../scripts/google-sheets/writeoffs.gs',import.meta.url),'utf8');
const plan=vm.runInNewContext(source+'\nplan');
const head=['',null,null,...Array.from({length:31},(_,i)=>i+1)];
const db={rules:{milk:{name:'Молоко',daily:true,limit:0.2}},days:{},removed:{},through:4};
const run=(row,args={})=>plan('Васька',[[],head,[' молоко ',null,null,...row]],{...db,...args});
test('limit inclusive, future, invalid, formula and excess excluded',()=>{
  const r=run(['0,2',0.21,-1,'=1',0.1]);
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
  assert.throws(()=>plan('Хэппи',[[],head],db));
  assert.throws(()=>plan('ЮЗ',[[],[]],db));
  const result=plan('ЮЗ',[[],head,['Молоко',null,null,0.2],['молоко']],db);
  assert.equal(result.imports.length,0);
  assert.equal(result.writes.length,0);
});
test('new application item creates its own row, total and original date',()=>{
  const r=plan('ЮЗ',[[],head,['Другие списания:']],{...db,days:{3:{status:'pending',values:{milk:1}}}});
  assert.equal(r.writes[0].row,3);
  assert.equal(r.writes[1].value,'=SUM(D4:AH4)');
  assert.equal(r.writes[2].col,5);
});
