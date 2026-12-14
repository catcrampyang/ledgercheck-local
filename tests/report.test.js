'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const L=require('../reconcile');
const R=require('../review-report');
const row=(line,cents,id='',memo='')=>({line,iso:'2026-10-01',id,memo,cents});
test('review CSV preserves original base states and segregates group candidates',()=>{
  const a=row(2,-1500n,'B'),b=row(2,-700n),c=row(3,-800n);
  const data=R.exportCsv([{status:'left_only',left:a,reason:'old'}],
    [{id:'L2-R2.3',left:[a],right:[b,c],reason:'same total'}],
    {'L2-R2.3':{status:'accepted',note:'=1+1'}},()=>{throw Error('not a suggestion')});
  const csv=L.parse(data).rows.map(x=>x.cells);
  assert.equal(csv[0][0],'基础结果');assert.equal(csv[0][1],'仅左表');
  assert.match(csv[1][0],/拆并候选/);assert.equal(csv[1][3],'已采纳');
  assert.equal(csv[1][4],"'=1+1");assert.equal(csv[1][12],'2、3');
  assert.equal(csv[1][16],'-15.00');assert.equal(csv[1][18],'0.00');
});
test('review CSV keeps pending suggestions distinct and sanitizes imported fields',()=>{
  const a=row(5,1n,'@x','\t=script'),b=row(6,1n,'','+cmd');
  const csv=L.parse(R.exportCsv([{status:'suggested',left:a,right:b,reason:'window'}],[],{},()=>'base-5-6')).rows[0].cells;
  assert.equal(csv[3],'待人工复核');assert.equal(csv[8],"'@x");assert.equal(csv[11],"'\t=script");assert.equal(csv[17],"'+cmd");
});
