'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const L=require('../reconcile');
const C=require('../controls');
const make=(rows,invert=false)=>{
  const d=L.parse('date,amount,id,memo\n'+rows);
  return L.normalize(d,L.autoMap(d.headers),{invert});
};
function run(l,r,invert=false){
  const left=make(l),right=make(r,invert);
  return C.analyze({left,right,rows:L.match(left,right),params:{invert}});
}
test('coverage distinguishes empty, disjoint ranges, interleaved days and overlapping days',()=>{
  const l='20260105,1,,\n20260101,-2,,\n20260105,3,,';
  assert.match(run(l,'20251231,1,,').period,/不相交/);
  assert.match(run(l,'20260102,1,,').period,/没有共同发生日/);
  const a=run(l,'20260105,1,,\n20260105,-2,,');
  assert.equal(a.left.first,'2026-01-01');assert.equal(a.left.last,'2026-01-05');
  assert.equal(a.left.dates.size,2);assert.equal(a.period,'共同发生日 1 天');
  for(const r of ['','20260132,4,,']){
    const x=run(l,r);
    assert.equal(x.gap,null);assert.equal(x.right.net,null);
    assert.match(x.period,/无法比较/);assert.equal(C.checkNet(x.right,'0').status,'empty');
    assert.ok(!C.exportCsv(x).includes('NaN'));
  }
});
test('repeated references include invalid peers, row signatures exclude invalids and respect ID case and memo',()=>{
  const a=run([
    'bogus,2, x ,AA','20260101,1,x,AA','20260101,1,X,AA','20260101,1,,AA',
    '20260101,1,,AB','2026-01-01,1.00,, AA ','2026-01-01,1.00, x ,AA'
  ].join('\n'),'20260101,1,x,AA');
  assert.deepEqual(a.left.ids,[[2,3,8]]);assert.deepEqual(a.right.ids,[]);
  assert.deepEqual(a.left.same,[[3,8],[5,7]]);
  assert.deepEqual(a.left.invalid,[2]);assert.equal(a.left.count,6);
  assert.equal(a.left.net,600n);assert.equal(a.gap,500n);
  assert.match(C.checkNet(a.left,'6').message,/1 行未计入/);
});
test('source-sign controls stay unchanged under inversion, compared totals do not',()=>{
  const l='20260101,7.01,A,',r='20260101,-8.03,A,\n20260102,1.02,B,';
  const a=run(l,r,true);
  assert.equal(a.right.positive,102n);assert.equal(a.right.negative,-803n);
  assert.equal(a.right.net,-701n);assert.equal(a.right.compared,701n);
  assert.equal(a.gap,0n);assert.equal(run(l,r).gap,1402n);
  assert.equal(C.checkNet(a.right,'(7.01)').status,'equal');
  assert.equal(C.checkNet(a.right,'-7.02').difference,1n);
  assert.equal(C.checkNet(a.right,'7.01').status,'different');
  assert.equal(C.checkNet(a.right,'').status,'skip');
  assert.equal(C.checkNet(run('20260101,0,,',r).left,'0').status,'equal');
});
test('control amounts compare integer cents including sums larger than the per-row amount limit',()=>{
  const amount='999999999999999999999999.99';
  const a=run('20260101,'+amount+',,\n20260102,0.02,,','20260101,0,,');
  assert.equal(C.checkNet(a.left,'1,000,000,000,000,000,000,000,000.01').status,'equal');
  assert.equal(C.checkNet(a.left,'999999999999999999999999.99').difference,2n);
  for(const x of ['=42','-','10.333','2,34.99','1e3','9'.repeat(30),'( -10 )']){
    assert.equal(C.checkNet(a.left,x).status,'error');
    assert.throws(()=>C.exportCsv(a,{left:x}),/控制净额/);
  }
});
test('diagnostic CSV retains issue locations, not source text; input and matching are untouched',()=>{
  const left=make('20260101,29,=Secret,"hidden\nprivate"\n20260101,29,=Secret,"hidden\nprivate"\n20260229,999,@x,@y');
  const right=make('20260101,58,=Secret,hidden');
  const rows=L.match(left,right);
  const before=structuredClone({left,right,rows});
  const a=C.analyze({left,right,rows}),csv=C.exportCsv(a,{left:'+58.00',right:'57.99'});
  assert.deepEqual({left,right,rows},before);
  assert.equal(csv[0],'\ufeff');assert.doesNotMatch(csv,/Secret|hidden|private|999|@x|@y/);
  const records=L.parse(csv).rows.map(r=>r.cells);
  assert.ok(records.every(r=>r.length===4));
  assert.deepEqual(records.find(r=>r[0]==='原表净额减控制净额'),['原表净额减控制净额','0.00','0.01','']);
  assert.deepEqual(records.filter(r=>r[0]==='疑似重复'&&r[3]).map(r=>r[1]),['2','4']);
  assert.equal(records.find(r=>r[0]==='无效行')[1],'6');
});
