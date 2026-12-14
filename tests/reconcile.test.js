'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const L=require('../reconcile');
function make(s,options){const doc=L.parse(s);return L.normalize(doc,L.autoMap(doc.headers),options);}
function both(a,b,d=2){return L.match(make('date,amount,id,memo\n'+a),make('date,amount,id,memo\n'+b),d);}
const D='2026-10-01';
const r=(c,id='',d=D,m='')=>[d,c,id,m].join(',');
test('CSV BOM, CRLF, quoted delimiters, doubled quotes and record start line',()=>{
 const v=L.parse('\ufeff日期,金额,备注\r\n2026-10-01,1,"甲,\r\n乙""丙"\r\n2026-10-02,2,正常');
 assert.deepEqual(v.headers,['日期','金额','备注']);
 assert.equal(v.rows[0].cells[2],'甲,\r\n乙"丙');
 assert.deepEqual(v.rows.map(x=>x.line),[2,4]);
});
test('TSV and semicolon separated headers',()=>{
 assert.equal(L.parse('date\tamount\n2026-10-01\t1').delimiter,'\t');
 assert.equal(make('date;amount\n2026-10-01;4.00').valid[0].cents,400n);
});
test('reject malformed quotes cleanly',()=>{
 assert.throws(()=>L.parse('date,amount\n"2026-10-01,4'),/未闭合/);
 assert.throws(()=>L.parse('date,amount\n"2026-10-01"x,4'),/引号格式/);
});
test('signed exact amount, no floats',()=>{
 assert.equal(L.amount('(1,234.56)'),-123456n);
 assert.equal(L.amount('0.10')+L.amount('+0.20'),30n);
 assert.equal(L.amount('9007199254740993.42'),900719925474099342n);
 for(const s of ['1.234','2,10','1e4','', '1,23,4.00','NaN'])assert.throws(()=>L.amount(s),/金额/);
});
test('date validation independent of local time',()=>{
 assert.equal(L.date('2024-2-29')[0],'2024-02-29');
 assert.equal(L.date('2024年2月29日')[0],'2024-02-29');
 for(const s of ['2025-02-29','2026-13-01','02/03/2026','2026-02/01','2026-00-01'])assert.throws(()=>L.date(s),/日期/);
});
test('weak evidence is only a candidate; true reverse-uniqueness',()=>{
 assert.equal(both(r(12),r(12))[0].status,'suggested');
 assert.deepEqual(both([r(12),r(12)].join('\n'),r(12)).map(x=>x.status),['ambiguous_left','ambiguous_left','ambiguous_right']);
 assert.deepEqual(both(r(12),[r(12),r(12)].join('\n')).map(x=>x.status),['ambiguous_left','ambiguous_right','ambiguous_right']);
});
test('unique ID match, amount and date conflicts; no cross-ID guesses',()=>{
 assert.equal(both(r(1,'X'),r(1,'X','2026-10-03'))[0].status,'matched');
 assert.equal(both(r(1,'X'),r(2,'X','2026-10-04'))[0].status,'conflict');
 assert.deepEqual(both(r(1,'X'),r(1,'Y')).map(x=>x.status),['left_only','right_only']);
 assert.equal(both(r(1,'001'),r(1,'1'))[0].status,'left_only');
});
test('duplicates and invalid ID peers quarantine both sides',()=>{
 assert.deepEqual(both([r(12,'X'),r(12,'X')].join('\n'),r(12,'X')).map(v=>v.status),['duplicate','duplicate','duplicate']);
 assert.deepEqual(both([r(12,'X'),r('12.345','X')].join('\n'),r(12,'X')).map(v=>v.status),['invalid_left','duplicate','duplicate']);
});
test('positive and negative never match unless invert explicitly selected',()=>{
 assert.equal(both(r(-12),r(12))[0].status,'left_only');
 const v=make('date,amount,id,memo\n'+r(-12),{invert:true});
 assert.equal(v.valid[0].cents,1200n);
});
test('column mapping, malformed row preserved and amounts distinguish invalid',()=>{
 const v=make('摘要,记账日期,金额,凭证号\n设备,2026-10-01,4,N-1\n错误,2026-10-02,5');
 assert.equal(v.valid[0].id,'N-1');assert.equal(v.invalid[0].line,3);
 assert.throws(()=>L.normalize(L.parse('date,amount'),{date:0,amount:0}),/两个字段/);
});
test('export Excel formula-safe text; decimal amounts remain numeric',()=>{
 const v=both(r(-1,'=2+2',D,'@command'),r(-1,'=2+2'));
 const o=L.exportCsv(v);
 assert.equal(o[0],'\ufeff');assert.ok(o.includes(`"'=2+2","-1.00","'@command"`));
 assert.equal(L.protect(' \t=SUM(0)'),"' \t=SUM(0)");
});
test('balanced reconciliation never drops a source row',()=>{
 const a=make('date,amount,id,memo\n'+[r(1,'A'),r(2,'A'),r(3,'B'),r(14,'Q'),r(10),r('xx','E')].join('\n'));
 const b=make('date,amount,id,memo\n'+[r(1,'A'),r(5,'B'),r(10),r(7,'C'),r('xx','Z')].join('\n'));
 const result=L.match(a,b);
 assert.equal(result.filter(q=>q.left).length,a.valid.length+a.invalid.length);
 assert.equal(result.filter(q=>q.right).length,b.valid.length+b.invalid.length);
 assert.equal(new Set(result.filter(q=>q.left).map(q=>q.left.line)).size,a.valid.length+a.invalid.length);
 assert.equal(new Set(result.filter(q=>q.right).map(q=>q.right.line)).size,b.valid.length+b.invalid.length);
});
test('large same-amount cluster does not build every pair',()=>{
 const n=10000;const a=Array.from({length:n},(_,i)=>({day:0,cents:1200n,id:'',line:i+2}));
 const b=a.map(x=>({...x}));
 const out=L.match({valid:a,invalid:[]},{valid:b,invalid:[]},0);
 assert.equal(out.length,2*n);assert.equal(out[0].status,'ambiguous_left');
});
test('bank exports may contain compact dates or a local timestamp; date stays as written',()=>{
 assert.equal(L.date('20261001')[0],'2026-10-01');
 assert.equal(L.date('2026/10/1 23:59:59.123')[0],'2026-10-01');
 for(const s of ['20261032','2026-10-01 24:00','2026-10-01 23:59:60','2026-10-01T20:00:00+08:00'])assert.throws(()=>L.date(s),/日期/);
});
test('limits pathological amount digits and protects full-width formula markers',()=>{
 assert.throws(()=>L.amount('1'.repeat(5000)),/24 位/);
 assert.throws(()=>L.amount('1'.repeat(25)),/24 位/);
 assert.equal(L.protect('＝示例'),"'＝示例");
});
test('leading whitespace records cannot hijack the delimiter; column width is bounded',()=>{
 const doc=L.parse('\n\t \r\ndate,amount\n20261001,2');
 assert.equal(doc.delimiter,',');assert.deepEqual(doc.headers,['date','amount']);
 assert.equal(doc.rows[0].line,4);
 assert.throws(()=>L.parse(Array(257).fill('x').join(',')),/256 列/);
});
