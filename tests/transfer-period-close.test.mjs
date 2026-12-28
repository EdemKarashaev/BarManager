import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const context = vm.createContext({console});
vm.runInContext(fs.readFileSync(new URL('../scripts/google-sheets/transfer-period-close.gs', import.meta.url),'utf8'),context);
const plan=(grid,items)=>JSON.parse(JSON.stringify(context.planTransferPeriodClose(grid,items,{start:'2026-12-28',end:'2027-01-31'},'2026-12-01',72009819)));
const names=['Фьюче','Площадь','Восход','Север','Остров','ЮЗ','Победа','Хэппи'];
const canonical=['Фьюче','Площадь','Восход','Озерки','Васька','ЮЗ','Победа','Хэппи'];
const id=n=>String(n).padStart(8,'0')+'-0000-4000-8000-000000000001';
const blank=()=>Array.from({length:22},()=>({v:'',f:'',n:''}));
function fixture() {
  const grid=[blank(),blank()];
  grid[0][1].v='Отправитель';grid[0][3].v='Наименование';
  names.forEach((name,i)=>{grid[1][6+2*i].v=name;});
  for(const name of names) {
    const row=blank();row[1].v=name;
    grid.push(row,blank(),blank(),blank(),blank());
  }
  return grid;
}
function item(grid,n,sender,recipient,row,status,day='2026-12-20') {
  const target=grid[2+sender*5+row];
  target[2].v=day;target[3].v='Лимон';target[4].v='кг';
  target[6+2*recipient]={v:2,f:'',n:'BarManager item: '+id(n)};
  target[7+2*recipient].v=status==='completed'?'Принято':status==='cancelled'?'Отменено':status==='pending_sender'||status==='disputed'?'Расхождение приёмки':'Ожидает приёмки';
  return {id:id(n),transfer_id:id(n+100),sent_day:day,status,sender:canonical[sender],recipient:canonical[recipient],product:'Лимон',unit:'кг',sent_quantity:2,received_quantity:status==='completed'?2:null};
}
// Apply grid-changing operations in order. Formatting requests do not change cell data.
function simulate(grid,requests) {
  grid=structuredClone(grid);
  for(const req of requests) {
    if(req.repeatCell?.fields==='userEnteredValue,note') {
      const r=req.repeatCell.range;for(let i=r.startRowIndex;i<r.endRowIndex;i++)for(let j=r.startColumnIndex;j<r.endColumnIndex;j++)grid[i][j]={v:'',f:'',n:''};
    } else if(req.deleteDimension) {
      const r=req.deleteDimension.range;grid.splice(r.startIndex,r.endIndex-r.startIndex);
    } else if(req.insertDimension) {
      const r=req.insertDimension.range;grid.splice(r.startIndex,0,...Array.from({length:r.endIndex-r.startIndex},blank));
    } else if(req.updateCells) {
      const r=req.updateCells.start;grid[r.rowIndex][r.columnIndex].v=req.updateCells.rows[0].values[0].userEnteredValue.stringValue;
    }
  }
  return grid;
}
const countBlanks=grid=>{
  const result={};let sender;
  for(const row of grid.slice(2)) {
    if(row[1].v){sender=row[1].v;result[sender]=0;}
    if(row.every((c,i)=>(i===1||c.v==='')&&!c.f&&!c.n))result[sender]++;
  }return result;
};
test('archives all old sent items, maintains mixed rows and 3 empty slots in 8 blocks',()=>{
  const grid=fixture();
  const items=[item(grid,1,0,1,0,'completed'),item(grid,2,0,2,0,'pending_receipt'),item(grid,3,0,3,1,'completed','2026-12-28'),item(grid,4,0,4,2,'completed'),item(grid,5,0,5,3,'pending_sender'),item(grid,6,0,6,4,'disputed')];
  items.push({id:id(7),status:'pending_sender',sent_day:'2026-11-25',sender:'Победа',recipient:'ЮЗ'});
  const p=plan(grid,items);
  assert.deepEqual(p.archiveItemIds,[id(1),id(2),id(4),id(5),id(6)]);
  assert.equal(p.retained,1);
  const updated=simulate(grid,p.requests);
  assert.deepEqual(countBlanks(updated),Object.fromEntries(canonical.map(name=>[name,3])));
  const notes=updated.flat().map(c=>c.n);
  for(const n of [3])assert.ok(notes.includes('BarManager item: '+id(n)));
  for(const n of [1,2,4,5,6])assert.ok(!notes.includes('BarManager item: '+id(n)));
  assert.ok(p.requests.some(r=>r.deleteDimension));
});
test('refuses mismatched quantity, duplicate ID, missing completed positions and manual values',()=>{
  const grid=fixture();const i=item(grid,1,0,1,0,'completed');
  const changed=structuredClone(grid);changed[2][8].v=3;
  assert.throws(()=>plan(changed,[i]),/не совпадает/);
  const dup=structuredClone(grid);dup[3]=structuredClone(dup[2]);dup[3][1].v='';
  assert.throws(()=>plan(dup,[i]),/Повтор позиции/);
  assert.throws(()=>plan(fixture(),[i]),/Не все позиции/);
  const manual=fixture();manual[2][8].v=9;
  assert.throws(()=>plan(manual,[]),/Неоднозначная/);
});
test('archives pending positions during the period and preserves future positions',()=>{
  const grid=fixture();
  const a=item(grid,1,1,2,0,'pending_receipt','2026-12-01');
  const b=item(grid,2,1,3,1,'completed','2027-01-01');
  const p=plan(grid,[a,b]);assert.deepEqual(p.archiveItemIds,[id(1)]);
  assert.equal(p.retained,1);
});
test('adds blank reserve for future movements',()=>{
  const grid=fixture();
  const items=[0,1,2,3].map(n=>item(grid,n+1,0,n+1,n,'pending_receipt','2027-01-02'));
  const p=plan(grid,items);assert.equal(p.retained,4);assert.ok(p.requests.some(r=>r.insertDimension));
  assert.deepEqual(countBlanks(simulate(grid,p.requests)),Object.fromEntries(canonical.map(name=>[name,3])));
});
