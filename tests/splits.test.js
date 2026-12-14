'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../reconcile');
const S = require('../splits');

function ledger(entries) {
  const csv = entries.map(entry => {
    const [amount, day = 12, id = ''] = Array.isArray(entry) ? entry : [entry];
    return ['2026-11-' + day, amount, id].join(',');
  });
  const doc = L.parse(['date,amount,id', ...csv].join('\n'));
  return L.normalize(doc, L.autoMap(doc.headers));
}
const rows = (a, b, days) => L.match(ledger(a), ledger(b), days);
const find = (a, b, days) => S.find(rows(a, b, days), days);
const none = { proposals: [], limited: false, ambiguous: 0 };

test('exact cents in both directions, deterministic row IDs and no auto-confirmation', () => {
  const input = rows(['0.30', '-2.92', -4, -3], ['0.10', '0.20', '-9.92']);
  const before = structuredClone(input);
  const result = S.find(input);
  assert.deepEqual(result.proposals.map(x => x.id), ['L2:R2,3', 'L3,4,5:R4']);
  assert.equal(result.proposals[0].left[0], input[0].left);
  for (const p of result.proposals) {
    const sum = rows => rows.reduce((v, r) => v + r.cents, 0n);
    assert.equal(sum(p.left), sum(p.right));
    assert.match(p.reason, /人工确认/);
  }
  assert.deepEqual(input, before);
  assert.deepEqual(S.find([...input].reverse()), result);
});

test('checks every detail against the total date, inclusive; source order wins over date order', () => {
  const input = rows([100], [[20, 14], [80, 10]]);
  assert.deepEqual(S.find(input, 1), none);
  assert.equal(S.find(input, 2).proposals[0].id, 'L2:R2,3');
  assert.deepEqual(find([10], [3, 2, [5, 13]], 0), none);
  assert.equal(find([10], [3, 2, 5], 0).proposals.length, 1);
  for (const d of [-1, 31, 1.5, '2']) assert.throws(() => S.find(input, d), /窗口/);
});

test('integer precision beyond Number.MAX_SAFE_INTEGER and a single cent short', () => {
  const parts = ['9007199254740993.31', '0.11'];
  assert.equal(find(['9007199254740993.42'], parts).proposals.length, 1);
  assert.deepEqual(find(['9007199254740993.43'], parts), none);
});

test('no mixed signs, zero padding, four parts, or reuse of the same detail', () => {
  assert.deepEqual(find([10], [12, -2]), none);
  assert.deepEqual(find([0], [1, -1]), none);
  assert.deepEqual(find([10], [1, 2, 3, 4]), none);
  assert.deepEqual(find([10], [5, 1]), none);
  assert.equal(find([10], [0, 5, 5]).proposals[0].id, 'L2:R3,4');
  assert.equal(find([-1, -1, -1], [-3]).proposals.length, 1);
});

test('does not bypass conflicting references or disturb one-to-one results', () => {
  const ref = (amount, id) => [amount, 12, id];
  assert.deepEqual(find([ref(10, 'A')], [ref(3, 'B'), 7]), none);
  assert.deepEqual(find([ref(10, 'A')], [ref(3, 'A'), 7]), none);
  assert.equal(find([ref(10, 'A')], [3, 7]).proposals.length, 1);
  assert.equal(find([10], [ref(3, 'A'), ref(7, 'B')]).proposals.length, 1);
  assert.deepEqual(find([10, 3], [3, 7]), none);
  assert.deepEqual(find([10, 3, 3], [3, 7]), none);
  assert.deepEqual(find([10], [ref(3, 'A'), ref('bad', 'A'), 7]), none);
});

test('suppresses all competing explanations, including across directions, but keeps disjoint groups', () => {
  assert.deepEqual(find([10, 10], [4, 6]), { ...none, ambiguous: 2 });
  assert.deepEqual(find([10], [3, 7, 2, 5]), { ...none, ambiguous: 2 });
  assert.deepEqual(find([3], [1, 1, 1, 1]), { ...none, ambiguous: 4 });
  const result = find([10, 2, -30], [6, 4, 12, -25, -5]);
  assert.equal(result.ambiguous, 2); // L10 = R6 + R4 and R12 = L10 + L2
  assert.deepEqual(result.proposals.map(x => x.id), ['L4:R5,6']);
});

test('candidate and work limits both discard even an earlier apparently unique result', () => {
  const capped = { ...none, limited: true };
  assert.deepEqual(find([-10, 3], [-6, -4, ...Array(50).fill(1)]), capped);
  assert.deepEqual(find([100, ...Array(1500).fill(1)], [40, 60]), capped);
});

test('browser global works offline alongside the reconciliation engine', () => {
  const vm = require('node:vm'), fs = require('node:fs');
  const browser = vm.createContext({});
  for (const module of ['../reconcile', '../splits']) {
    vm.runInContext(fs.readFileSync(require.resolve(module), 'utf8'), browser);
  }
  const matched = browser.LedgerCheck.match(ledger([30, 70]), ledger([100]));
  assert.equal(browser.LedgerSplits.find(matched).proposals[0].id, 'L2,3:R2');
});
