import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const ctx=vm.createContext({});
for(const file of ['writeoffs.gs','writeoff-rollover.gs']) vm.runInContext(readFileSync(new URL('../scripts/google-sheets/'+file,import.meta.url),'utf8'),ctx);
const current=ctx.activeWriteoffPeriod('2026-12-28','2027-01-31');
const id='7b2e0dfe-83cf-4e21-b288-e8cb2a5b88af';
const tabs=vm.runInContext('WRITEOFF_ROLLOVER_TABS',ctx);
function fixture(){
 const meta={sheets:Object.entries(tabs).map(([title,sheetId])=>({properties:{title,sheetId,gridProperties:{rowCount:100,columnCount:39}}}))};
 const grids={};
 for(const tab of Object.keys(tabs)){
   const row=Array(39).fill('');
   row[0]='Позиция'; row[3]=3; row[34]='=SUM(D3:AH3)'; row[38]='=SUM(H3:AL3)';
   grids[tab]=[['Отчетный месяц:'],['Пиво','','',...current.dates.map(d=>Number(d.slice(-2))),'Итого:'],row];
 }
 return {meta,grids};
}
test('rollover archives first at caller, then request plan changes only dates and totals',()=>{
 const next=ctx.activeWriteoffPeriod('2027-02-01','2027-02-28');
 const {meta,grids}=fixture();
 const req=ctx.buildWriteoffRolloverRequests(meta,grids,current,next,id,{});
 assert.equal(req.filter(r=>r.deleteDimension).length,8);
 assert.ok(req.every(r=>!r.deleteSheet));
 assert.ok(req.some(r=>r.updateSpreadsheetProperties?.properties.title==='Списания Бар Февраль 2027'));
 assert.ok(req.some(r=>r.updateCells?.rows[0]?.values[0]?.userEnteredValue?.formulaValue==='=SUM(D3:AE3)'));
 assert.ok(req.some(r=>r.createDeveloperMetadata?.developerMetadata.metadataValue.includes(id)));
 assert.equal(grids['Озерки'][2][3],3,'the request builder is read-only');
});
test('unknown formulas and changed headers cannot be cleared',()=>{
 const next=ctx.activeWriteoffPeriod('2027-02-01','2027-03-31');
 let {meta,grids}=fixture();
 grids['Фьюче'][2][4]='=VLOOKUP(A3,A:D,2,FALSE)';
 assert.throws(()=>ctx.buildWriteoffRolloverRequests(meta,grids,current,next,id,{}),/Неизвестная формула/);
 ({meta,grids}=fixture());
 grids['Озерки'][1][3]=27;
 assert.throws(()=>ctx.buildWriteoffRolloverRequests(meta,grids,current,next,id,{}),/Проверьте даты/);
 assert.throws(()=>ctx.buildWriteoffRolloverRequests(meta,grids,current,next,'',{}),/Нет сохранённого снимка/);
});

test('unresolved manual review blocks a destructive rollover',()=>{
 const next=ctx.activeWriteoffPeriod('2027-02-01','2027-02-28');
 const {meta,grids}=fixture();
 assert.throws(()=>ctx.buildWriteoffRolloverRequests(meta,grids,current,next,id,{'Площадь':['Мандарин']}),/ручной проверке/);
});
