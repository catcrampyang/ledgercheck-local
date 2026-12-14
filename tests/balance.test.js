'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const L=require('../reconcile');
const B=require('../balance');
const sample=()=>structuredClone(B.sample);
test('confirmed timing items adjust the opposite balance, not the original amounts',()=>{
  const r=B.calculate(sample());
  assert.deepEqual(r.errors,[]);
  assert.deepEqual(r.opening,{bank:1000000n,book:1085500n});
  assert.deepEqual(r.adjusted,{bank:1090000n,book:1090000n});
  assert.equal(r.gap,0n);
  const x=sample();
  x.lines.push({...x.lines[0],ref:'记-3',amount:'0.01'});
  assert.equal(B.calculate(x).gap,1n);
  x.lines.push({...x.lines[2],ref:'银-5',amount:'0.02'});
  assert.equal(B.calculate(x).gap,-1n);
});
test('zero items, signed closing balances and precision past Number.MAX_SAFE_INTEGER',()=>{
  const x={asOf:'2024-02-29',bank:'(9,007,199,254,740,993.02)',book:'-9007199254740993.01',lines:[]};
  const r=B.calculate(x);
  assert.equal(r.gap,-1n);
  assert.equal(r.adjusted.book,-900719925474099301n);
  assert.equal(B.calculate({...x,bank:'0',book:'0'}).gap,0n);
});
test('missing evidence, future dates and invalid money never expose partial totals or CSV',()=>{
  const cases=[{asOf:'2026-02-29'},{bank:''},{book:'1e4'},{asOf:'2026-10-29'}];
  for (const update of [{kind:''},{kind:'constructor'},{amount:'0'},{amount:'-500'},{amount:'1.001'},
    {amount:'(1)'},{reason:' '},{ref:' '},{ref:'\u200B'},{reason:'\u200d'},{date:''},{date:'2026-11-01'}]) {
    const {lines}=sample();Object.assign(lines[0],update);cases.push({lines});
  }
  for (const update of cases) {
    const report=B.calculate({...sample(),...update});
    assert.ok(report.errors.length>0);
    assert.equal(report.adjusted,undefined);
    assert.throws(()=>B.exportCsv(report));
  }
});
test('reference collisions are blocked within a source even across categories',()=>{
  const x=sample();
  x.lines[0].ref=' Y-01 ';x.lines[1].ref='Ｙ-01';
  assert.equal(B.calculate(x).errors[0].field,'1.ref');
  x.lines[1].ref='Y-02';x.lines[2].ref='Y-01';
  assert.deepEqual(B.calculate(x).errors,[]);
});
test('worksheet keeps detail separate, records dates and protects arbitrary note and reference text',()=>{
  const x=sample();
  x.lines[0].ref='=A1';x.lines[0].reason='＠恶意,"文本"';
  const csv=B.exportCsv(B.calculate(x));
  assert.ok(csv.startsWith('\ufeff'));
  const {headers,rows}=L.parse(csv);
  assert.ok(rows.every(r=>r.cells.length===headers.length&&r.cells[0]===x.asOf));
  assert.equal(rows.filter(r=>r.cells[1]==='明细').length,4);
  assert.equal(rows.filter(r=>r.cells[1]==='汇总').length,8);
  assert.deepEqual(rows[9].cells.slice(4),['1200.00','2026-10-31',"'=A1","'＠恶意,\"文本\""]);
  assert.deepEqual(rows.filter(r=>r.cells[3]==='调节后余额').map(r=>r.cells[4]),['10900.00','10900.00']);
});
