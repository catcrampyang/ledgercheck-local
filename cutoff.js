(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./reconcile'));
  else root.LedgerCutoff = factory(root.LedgerCheck);
})(globalThis, function (L) {
  'use strict';

  // Apply to each normalized source BEFORE ID indexing, weak candidates and splits.
  // Keep original physical line numbers and the unmodified inputs for checkpoints.
  function scope(data, doc, cutoff) {
    if (cutoff === '') return data;
    if (typeof cutoff !== 'string' || L.date(cutoff)[0] !== cutoff) throw Error('请选择有效对账截止日');
    const valid = [], invalid = [], excluded = [];
    let unknown = 0;
    for (const row of data.valid) {
      if (row.iso <= cutoff) valid.push(row);
      else excluded.push({line:row.line, iso:row.iso, invalid:false});
    }
    // A shifted column is not a reliable date, even if the cell looks valid.
    const malformed = new Set();
    if (data.invalid.length) {
      for (const row of doc.rows) if (row.cells.length !== doc.headers.length) malformed.add(row.line);
    }
    for (const row of data.invalid) {
      let iso;
      if (!malformed.has(row.line)) {
        try { [iso] = L.date(row.iso); } catch { /* leave unassigned */ }
      }
      if (!iso) {
        unknown++;
        // Retain unknown-period IDs so the matcher cannot clear related rows.
        invalid.push({...row, error:'无法归期，请核对原单：' + row.error});
      } else if (iso <= cutoff) invalid.push(row);
      else excluded.push({line:row.line, iso, invalid:true});
    }
    return {valid, invalid, excluded, unknown};
  }

  // An exclusion log is not a ledger: omit amounts, IDs, memos and raw cells.
  function exportExcluded({left, right, params:{cutoff}}) {
    if (!cutoff || L.date(cutoff)[0] !== cutoff) throw Error('未设置对账截止日');
    const lines = [['对账截止日（含当日）','来源','原始行号','日期','期后行类型']];
    for (const [side, source] of [['左表',left],['右表',right]]) {
      for (const row of source.excluded) {
        lines.push([cutoff, side, row.line, row.iso, row.invalid ? '无效行，另查原表' : '有效行']);
      }
    }
    const quote = x => '"' + String(x).replace(/"/g, '""') + '"';
    return '\uFEFF' + lines.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
  }

  return {scope, exportExcluded};
});
