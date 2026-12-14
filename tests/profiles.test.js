'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../profiles.js');
const L=require('../reconcile.js');
const heads=[['交易日期','金额','流水号','摘要','渠道'],['凭证号','日期','金额','备注']];
const maps=[{date:0,amount:1,id:2,memo:3},{date:1,amount:2,id:0,memo:-1}];
const options={window:2,reverse:false,split:true};
const sources=()=>heads.map((headers,i)=>({headers:[...headers],map:{...maps[i]}}));
const save=(src=sources(),settings=options)=>P.serialize(src,settings);

test('a profile contains only column metadata and settings, not rows or reviews',()=>{
  const src=sources();
  src[0].rows=[{cells:['PRIVATE']}]; src[1].name='PRIVATE';
  src[0].map.note='PRIVATE';
  const text=save(src,{...options,note:'PRIVATE'});
  assert.equal(text.includes('PRIVATE'),false);
  const result=P.inspect(text,heads);
  assert.equal(result.ok,true);
  assert.deepEqual(result.settings,options);
  assert.deepEqual(result.changes.map(c=>c.map),maps);
  assert.ok(result.changes.every(c=>![...c.missing,...c.added,...c.removed,...c.moved].length));
});

test('reorder both files, add a column and remove unmapped columns without switching amounts',()=>{
  const left=L.parse('金额,交易日期,摘要,流水号,收款额\n-10.00,2026-11-01,示例,B-101,999.00');
  const right=L.parse('金额,凭证号,日期\n10.00,B-101,2026-11-01');
  const result=P.inspect(save(sources(),{window:0,reverse:true,split:false}),[left.headers,right.headers]);
  const [a,b]=result.changes;
  assert.equal(result.ok,true);
  assert.deepEqual(a.added,['收款额']);
  assert.deepEqual(a.removed,['渠道']);
  assert.deepEqual(a.moved,['交易日期','金额','流水号','摘要']);
  assert.deepEqual(b.removed,['备注']);
  assert.deepEqual(b.map,{id:1,amount:0,date:2,memo:-1});
  const x=L.normalize(left,a.map);
  const y=L.normalize(right,b.map,{invert:result.settings.reverse});
  assert.equal(x.valid[0].cents,-1000n);
  assert.equal(L.match(x,y,result.settings.window)[0].status,'matched');
});

test('block silent loss of mapped optional fields and avoid fuzzy matching',()=>{
  const changed=[['交易日期','金额 ','流水号','描述','渠道'],['记账号','日期','金额','备注']];
  const result=P.inspect(save(),changed);
  assert.equal(result.ok,false);
  assert.deepEqual(result.changes[0].missing,['金额列「金额」','备注列「摘要」']);
  assert.deepEqual(result.changes[1].missing,['编号列「凭证号」']);
  assert.deepEqual(result.changes[0].added,['金额 ','描述']);
});

test('blank, visually ambiguous, oversized or control-containing headings are rejected on both paths',()=>{
  for(const pair of [['金额','金额'],['Amount',' amount '],['ID','ＩＤ'],['','ID'],['x'.repeat(257),'ID'],['i\u200bd','ID']]){
    const src=sources();src[1].headers=pair.concat(['日期','摘要']);
    assert.throws(()=>save(src),/右表/);
    assert.throws(()=>P.inspect(save(),[heads[0],src[1].headers]),/右表/);
  }
});

test('strict validation rejects escaped duplicate fields, missing/invalid indices, wrong settings and extraneous data',()=>{
  const text=save();
  assert.throws(()=>P.inspect(text.replace('"window": 2','"win\\u0064ow": 1, "window": 2'),heads),/重复/);
  for(const mutate of [
    f=>{f.sources[1].map.id=-2;}, f=>{f.sources[1].map.date=-1;},
    f=>{f.sources[0].map.memo=2;}, f=>{f.sources[0].map.memo=5;},
    f=>{f.sources[0].map.id='2';}, f=>{delete f.sources[0].map.memo;},
    f=>{f.version=2;},f=>{f.settings.window=30.2;},f=>{f.settings.window=31;},
    f=>{f.settings.split='true';},f=>{f.settings.reverse=1;},f=>{f.sources[0].rows=[];},
    f=>{f.sources.reverse();f.sources.pop();}, f=>{f.sources[0].headers[0]=null;}
  ]){
    const file=JSON.parse(text);
    mutate(file);
    assert.throws(()=>P.inspect(JSON.stringify(file),heads));
  }
  assert.throws(()=>P.inspect('not JSON',heads),/JSON/);
  assert.throws(()=>P.inspect('账'.repeat(180000),heads),/512/);
});

test('quoted punctuation, markup and object-key-like column names are treated as literal text',()=>{
  const src=sources();
  src[0].headers=['A:"x"','__proto__','constructor','<img src=x>','\\:'];
  const result=P.inspect(save(src),[src[0].headers.slice().reverse(),heads[1]]);
  assert.equal(result.ok,true);
  assert.deepEqual(result.changes[0].map,{date:4,amount:3,id:2,memo:1});
});
