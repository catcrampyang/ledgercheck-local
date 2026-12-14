'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const L=require('../reconcile');
const S=require('../settlement');
const rows=(side,body)=>S.parse(S.headers[side]+'\n'+body,side);
const run=(channel,bank)=>S.compare(rows('channel',channel),rows('bank',bank));

test('settlement: the demo and source CSVs agree down to a one-cent gap',()=>{
  const docs=['channel','bank'].map(side=>{
    const fixture=readFileSync(path.join(__dirname,'../samples/settlement-'+side+'.csv'),'utf8');
    assert.deepEqual(S.parse(fixture,side),S.parse(S.demo[side],side));
    return S.parse(fixture,side);
  });
  const result=S.compare(...docs);
  assert.deepEqual(result.batches.map(g=>g.status),['gap','equal','channel','invalid','bank']);
  const [a,b,c,d,e]=result.batches;
  assert.deepEqual(a.parts,[100000n,10000n,600n,60n]);
  assert.deepEqual([a.expected,a.actual,a.gap],[89460n,89459n,1n]);
  assert.equal(b.actual,50000n);
  assert.equal(b.bank,2);
  assert.equal(c.gap,undefined);
  assert.equal(d.expected,undefined);
  assert.equal(d.actual,undefined);
  assert.equal(e.gap,undefined);
  const summary=L.parse(S.exportCsv(result));
  assert.equal(summary.rows.length,5);
  assert.deepEqual(summary.rows[0].cells.slice(9,12),['894.60','894.59','0.01']);
  const issues=L.parse(S.exportCsv(result,true));
  assert.equal(issues.rows.length,10);
  assert.ok(issues.rows.every(r=>r.cells[0]!=='B-1101'));
  assert.deepEqual(issues.rows.slice(0,5).map(r=>r.cells[4]),['2','3','4','5','2']);
});
test('settlement: type drives channel direction, bank debits and 24-digit values stay exact',()=>{
  const {batches:[a,b,c]}=run(
    'A,1,退款,17.20\nA,2,退还手续费,0.20\nB,3,收款,999999999999999999999999.01\nC,4,收款,0',
    'A,1,(20)\nA,2,+3.00\nB,3,999999999999999999999999.02\nC,4,0');
  assert.equal(a.status,'equal');
  assert.equal(a.actual,-1700n);
  assert.equal(b.gap,-1n);
  assert.equal(c.status,'equal');
});
test('settlement: duplicates across batches block all related groups, even if one row was malformed',()=>{
  const result=run('A,a,收款,100\nB,a,退款,-5\nC,c,收款,3\nD,d,收款,2',
    'A,1,100\nB,2,5\nC,3,3\nD,3,2,extra');
  assert.ok(result.batches.every(g=>g.status==='invalid'&&g.gap===undefined));
  assert.match(S.exportCsv(result,true),/流水号重复/);
  assert.match(S.exportCsv(result,true),/明细号重复/);
});
test('settlement: unknown batch holds otherwise equal groups, never zero-fills a missing side',()=>{
  const {unknown,batches}=run('A,1,收款,1\n,2,退款,1\nB,3,收款,0','A,a,1\nC,b,0');
  assert.equal(unknown,1);
  assert.deepEqual(batches.map(g=>g.status),['pending','invalid','channel','bank']);
  assert.deepEqual(batches.slice(2).map(g=>g.gap),[undefined,undefined]);
});
test('settlement: a malformed amount, type, ID or column count prevents partial sums',()=>{
  for(const bad of ['A,2,收款,1e3','A,2,退款,-1','A,2,优惠,1','A,2,收款,1.001','A,2','A,,收款,1','A,2,退款,','A,2,退款,3,extra']){
    const [g]=run('A,1,收款,100\n'+bad,'A,t,100').batches;
    assert.equal(g.status,'invalid',bad);
    assert.equal(g.expected,undefined);
  }
});
test('settlement: no matching by similar batch text or equal amounts',()=>{
  const {batches}=run(' 001 ,x,收款,11\na,y,收款,11','1,x,11\nA,y,11');
  assert.deepEqual(batches.map(g=>g.batch),['001','a','1','A']);
  assert.deepEqual(batches.map(g=>g.status),['channel','channel','bank','bank']);
});
test('settlement: report escapes formula prefixes, quotes and delimiter-bearing IDs',()=>{
  const result=run('"=SUM(1,2)","@""text",收款,2','=bad,＋123,4');
  const summary=L.parse(S.exportCsv(result)),issues=L.parse(S.exportCsv(result,true));
  assert.equal(summary.rows[0].cells[0],"'=SUM(1,2)");
  assert.deepEqual(issues.rows.map(r=>r.cells[5]),["'@\"text","'＋123"]);
});
test('settlement: strict headers, empty data and one-sided batches',()=>{
  assert.throws(()=>S.parse('批次号,金额,明细号,类型\nA,1,2,收款','channel'),/模板/);
  assert.throws(()=>run('',''),/没有数据/);
  assert.equal(run('','A,1,1').batches[0].status,'bank');
  assert.equal(run('A,1,退款,999','').batches[0].status,'channel');
});
