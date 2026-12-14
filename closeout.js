(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./reconcile'));
  else root.LedgerCloseout = factory(root.LedgerCheck);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (L) {
  'use strict';
  const sides = ['left', 'right'];
  const bands = ['0–7 天', '8–30 天', '31–60 天', '61–90 天', '91 天及以上', '基准日后', '无效行'];
  const bandOf = days => days === null ? 6 : days < 0 ? 5 : days <= 7 ? 0 :
    days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
  const empty = label => ({label, left:{count:0, cents:0n}, right:{count:0, cents:0n}});
  function defaultDate(rows) {
    // Anchor on the entire batch, not just outstanding rows: accepting a
    // suggestion must not shift the aging of unrelated transactions.
    let last = '';
    for (const row of rows) for (const side of sides) {
      const q = row[side];
      if (q && !q.error && q.iso > last) last = q.iso;
    }
    return last;
  }

  // Count each source only in its base row. A review item only annotates
  // that row; it never contributes a second amount or another row.
  function summarize({rows, items = [], decisions = {}, params = {}}, asOf) {
    const [iso, day] = L.date(asOf);
    if (params.cutoff && params.cutoff !== iso) throw Error('账龄基准日须与对账截止日相同。');
    const refs = {left:new Map(), right:new Map()};
    for (const item of items) {
      const review = Object.hasOwn(decisions, item.id) ? decisions[item.id].status : 'pending';
      for (const side of sides) for (const q of item[side]) {
        if (refs[side].has(q.line)) throw Error('复核建议重复引用来源行，无法生成交接清单。');
        refs[side].set(q.line, {item, review});
      }
    }
    const buckets = bands.map(empty), details = [];
    for (const row of rows) {
      if (row.status === 'matched') continue;
      for (const side of sides) {
        const q = row[side];
        if (!q) continue;
        const ref = refs[side].get(q.line);
        if (ref?.review === 'accepted') continue;
        const days = q.error ? null : day - q.day;
        const bucket = buckets[bandOf(days)];
        bucket[side].count++;
        if (!q.error) bucket[side].cents += q.cents;
        details.push({side, q, row, ref, days, band:bucket.label});
      }
    }
    return {asOf:iso, cutoff:params.cutoff || '', invert:!!params.invert, buckets, details};
  }

  function nextStep({q, row, ref}) {
    if (q.error) return '按行号修正原始数据后重新导入';
    if (ref?.review === 'rejected') return '建议已排除，另查对应记录';
    if (ref) return '核对候选对应的原始凭证';
    if (row.status === 'conflict') return '对照同编号两侧的日期与金额';
    if (row.status === 'duplicate') return '排查编号冲突及关联无效行';
    if (row.status.startsWith('ambiguous')) return '用凭证或业务信息区分同额候选';
    return '查找对侧记录，检查是否跨期';
  }

  function exportCsv({asOf, cutoff, invert, details}) {
    const line = cells => cells.map(x => '"' + String(x).replace(/"/g, '""') + '"').join(',');
    const header = ['基准日','账龄区间','相隔天数','来源','行号','日期','编号','对账金额','金额口径',
      '原始状态','原因','候选编号','复核状态','下一步'];
    if (cutoff) header.push('对账截止日（含当日）');
    const lines = [line(header)];
    for (const detail of details) {
      const {side, q, row, ref, days, band} = detail;
      // No memo, free-form notes or unparsed amounts. Invalid lines are
      // located by side and row, not by potentially shifted raw columns.
      lines.push(line([asOf, band, days === null || days < 0 ? '' : days,
        side === 'left' ? '左表' : '右表', q.line, q.error ? '' : L.protect(q.iso),
        q.error ? '' : L.protect(q.id), q.error ? '' : L.money(q.cents),
        q.error ? '不计金额' : side === 'right' && invert ? '右表取反后' : '按映射',
        L.labels[row.status], L.protect(row.reason), L.protect(ref?.item.id),
        !ref ? '' : ref.review === 'rejected' ? '已排除' : '待复核', nextStep(detail), ...(cutoff ? [cutoff] : [])]));
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  function mount({host, download, notify}) {
    function el(tag, text, id) {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      if (id) node.id = id;
      return node;
    }
    const bar = el('div'), label = el('label', '账龄基准日 '), input = el('input', '', 'agingAsOf');
    bar.className = 'bar';
    input.type = 'date'; input.min = '1900-01-01'; input.max = '9999-12-31'; input.required = true;
    const button = el('button', '导出未清交接 CSV', 'downloadHandover');
    button.type = 'button'; button.disabled = true;
    label.append(input); bar.append(label, button);
    const summary = el('p', '', 'agingSummary');
    summary.setAttribute('role', 'status');
    const hint = el('p');
    hint.className = 'help';
    const wrap = el('div'), table = el('table'), head = el('thead'), titles = el('tr');
    wrap.className = 'table-wrap'; wrap.tabIndex = 0; wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', '未清来源行账龄，可横向滚动');
    for (const name of ['账龄区间','左表行数','左表净额','右表行数','右表净额']) {
      const th = el('th', name); th.scope = 'col'; titles.append(th);
    }
    const body = el('tbody', '', 'agingBody');
    head.append(titles); table.append(head, body); wrap.append(table);
    const note = el('p');
    note.className = 'help';
    host.replaceChildren(bar, summary, hint, wrap, note);
    let data = null, report = null;
    function render() {
      report = null; button.disabled = true; body.replaceChildren();
      wrap.hidden = true; summary.textContent = note.textContent = '';
      if (!data) return;
      if (!input.value || !input.validity.valid) {
        summary.textContent = '请选择有效基准日，范围 1900-01-01 至 9999-12-31。';
        return;
      }
      try {
        report = summarize(data, input.value);
        summary.textContent = '未清来源行 ' + report.details.length + ' 条 · 同一差异涉及两表时，两侧各列一行。';
        for (const b of report.buckets) {
          const tr = el('tr');
          tr.append(el('td', b.label));
          for (const side of sides) {
            tr.append(el('td', String(b[side].count)), el('td', b.label === '无效行' ? '不计金额' : L.money(b[side].cents)));
          }
          body.append(tr);
        }
        wrap.hidden = false;
        note.textContent = (report.invert ? '右表按取反后的金额统计。' : '') +
          '净额保留正负号。交接清单含全部未清行，不受筛选影响，含编号和金额，不含摘要或复核备注。请妥善保管。';
        button.disabled = !report.details.length;
      } catch (err) { summary.textContent = err.message; }
    }
    input.addEventListener('input', render);
    button.addEventListener('click', () => {
      if (!report || !report.details.length) return;
      try { download(exportCsv(report), 'ledgercheck-handover-' + report.asOf + '.csv'); }
      catch (err) { notify(err.message); }
    });
    return {refresh(next) {
      const cutoff = next?.params?.cutoff;
      input.disabled = !!cutoff;
      if (!next) input.value = '';
      else if (cutoff) input.value = cutoff;
      else if (next.rows !== data?.rows) input.value = defaultDate(next.rows);
      hint.textContent = (cutoff ? '已按截止日重算，账龄基准日与截止日一致。'
        : '全批次：改基准日只改变账龄，不会还原历史未清项。做月结请在导入区选「按截止日重算」。') +
        '按交易日期计算相隔天数，不代表逾期。编号匹配和已采纳的行不计入，排除建议不等于解决差异。';
      data = next;
      render();
    }};
  }
  return {defaultDate, summarize, exportCsv, mount};
});
