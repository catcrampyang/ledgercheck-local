'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../reconcile');
const S = require('../splits');
const C = require('../closeout');

function source(lines, invert = false) {
  const doc = L.parse(['日期,金额,编号,备注', ...lines].join('\n'));
  return L.normalize(doc, {date:0, amount:1, id:2, memo:3}, {invert});
}
function run(left, right = [], invert = false) {
  const rows = L.match(source(left), source(right, invert));
  const pairs = rows.filter(r => r.status === 'suggested')
    .map(r => ({id:'pair-' + r.left.line + '-' + r.right.line, left:[r.left], right:[r.right]}));
  return {rows, items:S.find(rows).proposals.concat(pairs), decisions:{}, params:{invert}};
}

test('aging uses inclusive calendar-day boundaries, not local time or due dates', () => {
  const asOf = '2024-03-01';
  const days = [0,7,8,30,31,60,61,90,91,-1];
  const data = run(days.map((n, i) => {
    const date = new Date(Date.UTC(2024, 2, 1 - n)).toISOString().slice(0, 10);
    return date + ',' + (i % 2 ? '-1.01' : '1.00') + ',,';
  }).concat('2024-02-30,1000,,'));
  assert.equal(C.defaultDate(data.rows), '2024-03-02');
  const result = C.summarize(data, asOf);
  assert.deepEqual(result.buckets.map(b => b.left.count), [2,2,2,2,1,1,1]);
  assert.deepEqual(result.buckets.map(b => b.left.cents), [-1n,-1n,-1n,-1n,100n,-101n,0n]);
  assert.equal(result.buckets.every(b => b.right.count === 0), true);
  assert.throws(() => C.summarize(data, '2025-02-29'));
});

test('both legs of conflicts remain distinct; accepted pairs and splits leave only once', () => {
  const data = run(['2026-02-01,100,A,','2026-02-01,9,B,','2026-02-01,12,,','2026-02-01,7,,'],
    ['2026-02-01,100,A,','2026-02-01,10,B,','2026-02-01,5,,','2026-02-01,7,,','2026-02-01,7,,']);
  // Ambiguous 7s cannot be consumed by a candidate; B still contributes one leg on each side.
  assert.equal(data.items.length, 0);
  const first = C.summarize(data, '2026-02-01');
  assert.equal(first.details.length, 7);
  assert.deepEqual(first.buckets[0].left, {count:3,cents:2800n});
  assert.deepEqual(first.buckets[0].right, {count:4,cents:2900n});
  const batch = run(['2026-02-01,12,,','2026-02-03,6,,'],
    ['2026-02-01,5,,','2026-02-01,7,,','2026-02-03,6,,']);
  const [split, pair] = batch.items;
  const report = () => C.summarize(batch, '2026-02-03');
  assert.equal(report().details.length, 5);
  batch.decisions[split.id] = {status:'accepted'};
  assert.equal(report().details.length, 2);
  batch.decisions[pair.id] = {status:'accepted'};
  assert.equal(report().details.length, 0);
  batch.decisions[split.id] = {status:'rejected'};
  const rejected = report();
  assert.equal(rejected.details.length, 3);
  assert.equal(rejected.details.every(d => d.ref.review === 'rejected'), true);
  assert.equal(L.parse(C.exportCsv(rejected)).rows.every(r => r.cells[12] === '已排除'), true);
  delete batch.decisions[pair.id];
  assert.equal(report().details.length, 5);
  assert.equal(batch.rows.length, 4);
});

test('handover CSV protects spreadsheet text and excludes unparsed or irrelevant private fields', () => {
  const data = run(['2026-04-01,2,"＝A1",私密说明','@bad,=cmd,原值,不导出','2026-04-01,-3,,'],
    ['2026-04-02,3,,','2026-04-03,999999999999999999999999.99,"+a,""b""",'], true);
  data.decisions[data.items[0].id] = {status:'rejected', note:'非公开复核备注'};
  const report = C.summarize(data, '2026-04-01');
  const raw = C.exportCsv(report);
  assert.ok(raw.startsWith('\uFEFF'));
  assert.doesNotMatch(raw, /私密说明|@bad|=cmd|原值|不导出|非公开复核备注/);
  const records = L.parse(raw).rows.map(r => r.cells);
  assert.equal(records.length, 5);
  assert.equal(records.every(r => r.length === 14), true);
  assert.equal(records.some(r => r[6] === "'＝A1"), true);
  const future = records.find(r => r[6] === "'+a,\"b\"");
  assert.equal(future[1], '基准日后');
  assert.equal(future[2], '');
  assert.equal(future[7], '-999999999999999999999999.99');
  assert.equal(future[8], '右表取反后');
  const invalid = records.find(r => r[1] === '无效行');
  assert.deepEqual(invalid.slice(3,9), ['左表','3','','','','不计金额']);
});

test('invalid-only batches can be handed off with an explicit date; no phantom matches', () => {
  const batch = run(['bad,12,B,','2026-01-01,abc,C,']);
  assert.equal(C.defaultDate(batch.rows), '');
  assert.equal(C.summarize(batch, '2026-02-01').buckets.at(-1).left.count, 2);
  const empty = run([], []);
  assert.equal(L.parse(C.exportCsv(C.summarize(empty, '2026-02-01'))).rows.length, 0);
  const matched = run(['2026-02-05,8,C,'], ['2026-02-06,8,C,']);
  assert.equal(C.defaultDate(matched.rows), '2026-02-06');
  assert.equal(C.summarize(matched, '2026-02-01').details.length, 0);
});
