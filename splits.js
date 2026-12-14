(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LedgerSplits = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const maxWork = 1000000, maxGroups = 10000;
  const byLine = (a, b) => a.line - b.line;
  const byDate = (a, b) => a.day - b.day || byLine(a, b);
  const lines = rows => rows.map(x => x.line).join(',');

  // Only examine unpaired rows left by LedgerCheck.match. Never change its decisions.
  function find(rows, days = 2) {
    if (!Number.isInteger(days) || days < 0 || days > 30) throw Error('日期窗口须是 0–30 的整数');
    const left = [], right = [];
    for (const row of rows) {
      if (row.status === 'left_only' && row.left.cents !== 0n) left.push(row.left);
      if (row.status === 'right_only' && row.right.cents !== 0n) right.push(row.right);
    }
    left.sort(byDate);
    right.sort(byDate);

    const groups = [], used = new Set(), shared = new Set();
    let budget = maxWork;
    function record(total, parts, totalOnLeft) {
      if (groups.length >= maxGroups) return false;
      for (const row of [total, ...parts]) {
        if (used.has(row)) shared.add(row);
        used.add(row);
      }
      parts.sort(byLine);
      groups.push(totalOnLeft ? { left: [total], right: parts } : { left: parts, right: [total] });
      return true;
    }

    function scan(totals, details, totalOnLeft) {
      if (details.length < 2) return true;
      let start = 0;
      for (const total of totals) {
        const target = total.cents, parts = [];
        while (start < details.length && details[start].day < total.day - days) start++;
        for (let i = start; i < details.length && details[i].day <= total.day + days; i++) {
          if (--budget < 0) return false;
          const part = details[i];
          // Shared IDs were already handled by match; don't override conflicting IDs.
          if (total.id && part.id) continue;
          if (target > 0n ? part.cents > 0n && part.cents < target
                          : part.cents < 0n && part.cents > target) parts.push(part);
        }

        // For i < j, every triple is found once via its earlier member k < i.
        // Keep all equal-valued rows: choosing just the first would hide ambiguity.
        const earlier = new Map();
        for (let i = 0; i < parts.length - 1; i++) {
          const a = parts[i], rest = target - a.cents;
          for (let j = i + 1; j < parts.length; j++) {
            if (--budget < 0) return false;
            const b = parts[j], remaining = rest - b.cents;
            if (remaining === 0n && !record(total, [a, b], totalOnLeft)) return false;
            const matches = earlier.get(remaining);
            if (matches) {
              for (const c of matches) if (!record(total, [c, a, b], totalOnLeft)) return false;
            }
          }
          if (!earlier.has(a.cents)) earlier.set(a.cents, []);
          earlier.get(a.cents).push(a);
        }
      }
      return true;
    }

    // An unfinished search cannot prove uniqueness, even for groups already seen.
    if (!scan(left, right, true) || !scan(right, left, false)) {
      return { proposals: [], limited: true, ambiguous: 0 };
    }
    const proposals = [];
    for (const { left, right } of groups) {
      if (left.some(q => shared.has(q)) || right.some(q => shared.has(q))) continue;
      const id = 'L' + lines(left) + ':R' + lines(right);
      const reason = left.length + ' 对 ' + right.length + '：同向合计相等，日期在窗口内，无其他组合占用这些行；需人工确认';
      proposals.push({ id, left, right, reason });
    }
    return { proposals, limited: false, ambiguous: groups.length - proposals.length };
  }
  return { find };
});
