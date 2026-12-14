'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const L = require('../reconcile');
const R = require('../review');

const left = L.parse('日期,金额,流水号,摘要,其他\n2026-10-01,123.45,0007,私密摘要,保留\n无效日期,xx,,坏行');
const right = L.parse('date,amount,id,memo\n2026-10-02,123.45,,right-only');
const input = {left, right, leftMap:L.autoMap(left.headers), rightMap:L.autoMap(right.headers),
  days:2, invert:false, split:true};
const hash = 'd330c3f710f727219d358523bb3f8ed0a0e2cc260793b26ebc9f764b6c074534';
const decisions = {
  'pair-2-2': {status:'accepted', note:'核对："OK"\\\n备注: {"status":"保留原文"}'},
  'split-5-8-9': {status:'rejected', note:''}
};
const ids = Object.keys(decisions);
const saved = R.serialize(hash, decisions);

test('stable SHA-256 across key ordering, CSV byte order marks and platforms', async () => {
  assert.equal(await R.fingerprint(input), hash);
  const leftMap = Object.fromEntries(Object.entries(input.leftMap).reverse());
  const same = L.parse('\ufeffdate,amount,id,memo\r\n2026-10-02,123.45,,right-only\r\n');
  assert.equal(await R.fingerprint({...input, leftMap, right:same}), hash);
  const script = readFileSync(require.resolve('../review'), 'utf8');
  const browser = {crypto:globalThis.crypto, TextEncoder};
  vm.runInNewContext(script, browser);
  assert.equal(await browser.LedgerReview.fingerprint(input), hash);
  assert.equal(browser.LedgerReview.serialize(hash, decisions), saved);
  const node = {module:{exports:{}}, require, TextEncoder};
  vm.runInNewContext(script, node);
  assert.equal(await node.module.exports.fingerprint(input), hash);
  const insecure = {TextEncoder};
  vm.runInNewContext(script, insecure);
  await assert.rejects(insecure.LedgerReview.fingerprint(input), /指纹/);
});

test('mappings, settings, sides and every parsed row bind the checkpoint', async () => {
  for (const changes of [
    {days:0}, {invert:true}, {split:false}, {left:right, right:left},
    {leftMap:{...input.leftMap, memo:4}}, {rightMap:{...input.rightMap, id:-1}},
    {left:{...left, delimiter:';'}}, {left:{...left, headers:[...left.headers, 'extra']}},
    {left:{...left, rows:[...left.rows].reverse()}},
    {right:{...right, rows:[{...right.rows[0], line:3}]}},
    {left:{...left, rows:[left.rows[0]]}}
  ]) {
    const other = await R.fingerprint({...input, ...changes});
    assert.notEqual(other, hash);
    assert.throws(() => R.restore(saved, other, ids), /不一致/);
  }
  for (const [row, column] of [[0,1], [0,4], [1,1]]) {
    const copy = structuredClone(input);
    copy.left.rows[row].cells[column] += '0';
    assert.notEqual(await R.fingerprint(copy), hash);
  }
  await assert.rejects(R.fingerprint({...input, days:NaN}));
  await assert.rejects(R.fingerprint({...input, leftMap:null}));
  await assert.rejects(R.fingerprint({...input, invert:'false'}));
});

test('checkpoint only carries a versioned hash and explicit decisions, not source data', () => {
  assert.deepEqual(JSON.parse(saved), {
    format:'ledgercheck-review', version:1, fingerprint:hash,
    decisions:ids.map(id => ({id, ...decisions[id]}))
  });
  assert.doesNotMatch(saved, /私密摘要|right-only|123\.45|坏行|0007/);
  assert.equal(R.serialize(hash, new Map(Object.entries(decisions).reverse())), saved);
  const restored = R.restore(saved, hash, new Set(ids));
  assert.deepEqual(restored, decisions);
  restored[ids[0]].note = 'changed';
  assert.deepEqual(R.restore(saved, hash, ids.values()), decisions);
  assert.deepEqual(R.restore(R.serialize(hash, {}), hash, []), {});
  assert.deepEqual(R.restore(JSON.stringify(JSON.parse(saved), null, 2), hash, ids), decisions);
});

test('reject a malformed envelope and repeated JSON keys, including escaped aliases', () => {
  const file = JSON.parse(saved);
  for (const text of [
    '', 'null', 'not JSON', '[]', null, saved.slice(0,-1),
    saved.replace('"version":1', '"version":2,"version":1'),
    saved.replace('"note":', '"n\\u006fte":"earlier","note":'),
    ...[{version:2}, {format:'wrong'}, {fingerprint:'x'}, {history:[]}, {decisions:{}}, {decisions:null}]
      .map(mod => JSON.stringify({...file, ...mod}))
  ]) assert.throws(() => R.restore(text, hash, ids));
  assert.throws(() => R.restore(saved, '', ids));
  assert.throws(() => R.restore(saved, hash, ids[0]));
  assert.throws(() => R.restore(saved, hash, [ids[0]]), /未知/);
  assert.throws(() => R.serialize('bad', {}));
  assert.throws(() => R.serialize(hash, []));
});

test('reject the whole checkpoint when a later decision is malformed or duplicated', () => {
  const file = JSON.parse(saved), [first, second] = file.decisions;
  for (const bad of [
    first, null, {}, {...second, id:0}, {...second, status:'pending'}, {...second, note:42},
    {...second, note:'a'.repeat(501)}, {...second, note:'\0'}, {...second, rows:[]}, {id:second.id, status:'accepted'}
  ]) {
    const text = JSON.stringify({...file, decisions:[first,bad]});
    assert.throws(() => R.restore(text, hash, ids));
  }
  for (const id of ['__proto__','prototype','constructor','toString','', 'a'.repeat(129), 'foo\nbar']) {
    const bad = JSON.stringify({...file, decisions:[{...first, id}]});
    assert.throws(() => R.restore(bad, hash, [id]));
    assert.throws(() => R.serialize(hash, new Map([[id, decisions[ids[0]]]])));
  }
  assert.throws(() => R.serialize(hash, {a:{status:'rejected', note:'', cells:[]}}));
  assert.throws(() => R.serialize(hash, {a:{status:'invalid', note:''}}));
  assert.throws(() => R.serialize(hash, {a:{status:'accepted', note:'x'.repeat(501)}}));
  assert.deepEqual(R.restore(saved, hash, ids), decisions);
});

test('enforce note, count and UTF-8 byte limits', () => {
  const one = {a:{status:'accepted', note:'文'.repeat(R.maxNoteLength)}};
  assert.deepEqual(R.restore(R.serialize(hash, one), hash, ['a']), one);
  const tooMany = {...JSON.parse(saved), decisions:Array(60001).fill(null)};
  assert.throws(() => R.restore(JSON.stringify(tooMany), hash, ids), /数量/);
  const overflow = '文'.repeat(Math.ceil(R.maxBytes / 3));
  assert.throws(() => R.restore(overflow, hash, ids), /16 MiB/);
});
