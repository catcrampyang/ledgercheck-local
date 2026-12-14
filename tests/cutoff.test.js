'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const L=require('../reconcile');
const S=require('../splits');
const C=require('../closeout');
const P=require('../cutoff');
const R=require('../review');

function source(rows,cutoff='',invert=false){
  const doc=L.parse(['日期,金额,流水号,摘要',...rows].join('\n'));
  const map=L.autoMap(doc.headers);
  const data=L.normalize(doc,map,{invert});
  return {doc,map,data,scoped:P.scope(data,doc,cutoff)};
}

test('cutoff before matching: next-month receipt cannot clear an outstanding ledger line',()=>{
  const cutoff='2026-10-31';
  const bank=source(['2026-11-01,1200,P-10,到账'],cutoff);
  const books=source(['20261031 23:59:59,-1200,P-10,收款'],cutoff,true);
  assert.equal(L.match(bank.data,books.data)[0].status,'matched');
  const rows=L.match(bank.scoped,books.scoped);
  assert.deepEqual(rows.map(r=>r.status),['right_only']);
  const handoff=C.summarize({rows,params:{cutoff,invert:true}},cutoff);
  assert.deepEqual(handoff.buckets[0].right,{count:1,cents:120000n});
  assert.equal(handoff.buckets[5].left.count,0);
  const csv=L.parse(C.exportCsv(handoff));
  assert.equal(csv.headers.at(-1),'对账截止日（含当日）');
  assert.equal(csv.rows[0].cells.at(-1),cutoff);
  assert.throws(()=>C.summarize({rows,params:{cutoff}},'2026-11-01'),/基准日/);
  assert.equal(L.match(P.scope(bank.data,bank.doc,'2026-11-01'),books.scoped)[0].status,'matched');
});

test('filter before indexing: excluded duplicate IDs and weak candidates cannot alter in-period evidence',()=>{
  const cutoff='2026-10-31';
  const bank=source(['20261101,80,A,','20261031,80,A,','20261031,16,,','20261101,16,,'],cutoff);
  const books=source(['20261031,80,A,','20261031,16,,'],cutoff);
  assert.deepEqual(L.match(bank.scoped,books.scoped).map(r=>r.status),['matched','suggested']);
  assert.deepEqual(bank.scoped.valid.map(r=>r.line),[3,4]);
  assert.deepEqual(bank.scoped.excluded.map(r=>r.line),[2,5]);
  assert.equal(bank.data.valid.length,4);
  assert.equal(P.scope(bank.data,bank.doc,''),bank.data);
});

test('unknown periods remain quarantined and block overlapping IDs; exclusions omit raw business fields',()=>{
  const cutoff='2026-10-31';
  const bank=source(['bad,10,P-10,私密摘要','20261101,broken,P-11,私密摘要','20261031,broken,P-12,私密摘要',
    '20261101,50,P-13,错列,extra','20261031,10,P-10,','20261031,5,P-11,','20261102,121.23,P-14,'],cutoff);
  const books=source(['20261031,10,P-10,','20261031,5,P-11,'],cutoff);
  assert.equal(bank.scoped.unknown,2);
  assert.deepEqual(bank.scoped.invalid.map(r=>r.line),[2,4,5]);
  assert.match(bank.scoped.invalid[0].error,/无法归期/);
  const rows=L.match(bank.scoped,books.scoped);
  assert.deepEqual(rows.filter(r=>r.status==='matched').map(r=>r.left.id),['P-11']);
  assert.equal(rows.filter(r=>r.status==='duplicate').length,2);
  const csv=P.exportExcluded({left:bank.scoped,right:books.scoped,params:{cutoff}});
  assert.doesNotMatch(csv,/私密摘要|121\.23|P-1|broken/);
  const omitted=L.parse(csv).rows.map(r=>r.cells);
  assert.equal(omitted.length,2);
  assert.equal(omitted.some(row=>row[2]==='3' && row[4].includes('无效')),true);
});

test('full-batch split acceptance cannot clear cutoff rows; every cutoff has a separate fingerprint',async()=>{
  const cutoff='2026-10-31';
  const bank=source(['20261101,960,,'],cutoff);
  const books=source(['20261031,360,,','20261031,600,,'],cutoff);
  const [split]=S.find(L.match(bank.data,books.data),2).proposals;
  const rows=L.match(bank.scoped,books.scoped);
  assert.equal(S.find(rows,2).proposals.length,0);
  assert.equal(C.summarize({rows,params:{cutoff}},cutoff).details.length,2);
  const input={left:bank.doc,right:books.doc,leftMap:bank.map,rightMap:books.map,days:2,invert:false,split:true};
  const hash=await R.fingerprint(input);
  assert.equal(await R.fingerprint({...input,cutoff:''}),hash);
  const first=await R.fingerprint({...input,cutoff});
  const next=await R.fingerprint({...input,cutoff:'2026-11-01'});
  assert.equal(new Set([hash,first,next]).size,3);
  const accepted={[split.id]:{status:'accepted',note:''}};
  const file=R.serialize(hash,accepted);
  assert.throws(()=>R.restore(file,first,[]),/不一致/);
  assert.throws(()=>R.restore(file,next,[split.id]),/不一致/);
  assert.deepEqual(R.restore(R.serialize(next,accepted),next,[split.id]),accepted);
  assert.throws(()=>R.restore(R.serialize(next,accepted),hash,[split.id]),/不一致/);
  for(const invalid of ['2026-02-29','20261101',null]){
    assert.throws(()=>P.scope(bank.data,bank.doc,invalid));
    await assert.rejects(R.fingerprint({...input,cutoff:invalid}),/截止日/);
  }
});
