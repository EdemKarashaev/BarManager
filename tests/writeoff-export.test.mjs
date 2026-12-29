import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const script=readFileSync(new URL('../scripts/google-sheets/writeoffs.gs',import.meta.url),'utf8');
const ctx=vm.createContext({});
vm.runInContext(script,ctx);
const json=x=>JSON.parse(JSON.stringify(x));
test('next period always begins one day after the inclusive end',()=>{
  for(const [last_day,source_end,a,b] of [
    ['2027-01-31','2027-01-31','2027-02-01','2027-02-28'],
    ['2026-12-31','2027-01-31','2027-01-01','2027-01-31'],
    ['2028-01-31','2028-01-31','2028-02-01','2028-02-29']
  ]) {
    const p=ctx.nextWriteoffPeriod({last_day,source_end});
    assert.deepEqual([p.start,p.end],[a,b]);
  }
});
test('single day keeps name and unit, trims both sides and rebuilds totals',()=>{
  const row=['tea','kg','',4,7,9,'=SUM(D3:F3)'];
  assert.deepEqual(json(ctx.exportSlice([row],1,1)),[['tea','kg','',7]]);
  const r=ctx.exportRangeRequests(42,[[],[],row],3,1,1);
  assert.equal(r[2].updateCells.rows[0].values[0].userEnteredValue.formulaValue,'=SUM(D3:D3)');
  assert.throws(()=>ctx.exportRangeRequests(42,[],3,2,2));
});
test('ignore only trailing empty rows after trimming the exported dates',()=>{
  const grid=[['tea', '', '', 1],[],['milk'],['','','','',9]];
  assert.deepEqual(json(ctx.exportSlice(grid,0,1)),[['tea','','',1],['','','',''],['milk','','','']]);
});
