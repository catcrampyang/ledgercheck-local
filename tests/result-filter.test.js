'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const L=require('../reconcile.js');
const {filter}=require('../result-filter.js');
const row=(iso,id)=>({iso,day:L.date(iso)[1],id,memo:''});
const same={status:'id_match',left:row('2026-01-01','A01'),right:row('2026-01-02','B01')};
const later={status:'right_only',right:row('2026-01-03','C01')};
const invalid={status:'invalid_left',left:{iso:'2026-01-02',memo:'缺列'}};
const data=[same,later,invalid];
test('date filters are inclusive, inspect either side, and do not infer invalid-row dates',()=>{
  assert.deepEqual(filter(data,{from:'2026-01-02',to:'2026-01-02'}).rows,[same]);
  assert.deepEqual(filter(data,{from:'2026-01-03'}).rows,[later]);
  assert.deepEqual(filter(data,{status:'invalid_left'}).rows,[invalid]);
});
test('date and text must match the same source row',()=>{
  assert.deepEqual(filter(data,{query:' b01 ',to:'2026-01-01'}).rows,[]);
  assert.deepEqual(filter(data,{query:' b01 ',from:'2026-01-02'}).rows,[same]);
});
test('bad ranges do not fall back to all data',()=>{
  assert.ok(filter(data,{from:'2026-02-30'}).error);
  assert.deepEqual(filter(data,{from:'2026-02-02',to:'2026-02-01'}).rows,[]);
  assert.ok(filter(data,{from:'2026-02-02',to:'2026-02-01'}).error);
});
