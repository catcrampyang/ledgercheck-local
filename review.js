(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(root.crypto?.subtle || require('node:crypto').webcrypto.subtle);
  else root.LedgerReview = factory(root.crypto?.subtle);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (subtle) {
  'use strict';
  const format = 'ledgercheck-review', version = 1;
  const maxNoteLength = 500, maxBytes = 16 * 1024 * 1024, maxDecisions = 60000;
  const isRecord = value => Object.prototype.toString.call(value) === '[object Object]';
  const hasFields = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));

  // Hash parsed data, not file names or normalized amounts. Preserve order,
  // source line numbers, invalid rows and unmapped cells. Never export this input.
  function source(doc, map) {
    if (!Array.isArray(doc?.headers) || !Array.isArray(doc.rows) || !isRecord(map)) {
      throw Error('缺少原始表格或列映射');
    }
    const mapping = Object.keys(map).sort().map(key => [key, map[key]]);
    if (!mapping.length || mapping.some(([, index]) => !Number.isInteger(index))) throw Error('列映射无效');
    return [doc.delimiter, doc.headers, doc.rows.map(r => [r.line, r.cells]), mapping];
  }

  async function fingerprint({left, right, leftMap, rightMap, days, invert, split, cutoff = ''}) {
    if (!subtle) throw Error('当前浏览器无法计算复核指纹，请在本地文件或 HTTPS 下打开');
    if (!Number.isInteger(days) || days < 0 || days > 30 || typeof invert !== 'boolean' || typeof split !== 'boolean') {
      throw Error('日期窗口、取反或拆分设置无效');
    }
    // Preserve the v0.2/v0.3 full-batch hash, but never share a decision
    // between full-batch and cutoff runs, even if identical rows qualified.
    const payload = [format, version, source(left, leftMap), source(right, rightMap), days, invert, split];
    if (cutoff !== '') {
      if (typeof cutoff !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(cutoff) || cutoff < '1900-01-01' ||
          !Number.isFinite(Date.parse(cutoff)) || new Date(cutoff).toISOString().slice(0, 10) !== cutoff) {
        throw Error('无效的对账截止日');
      }
      payload.push(['cutoff', cutoff]);
    }
    const text = JSON.stringify(payload);
    const bytes = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  }

  function checkHash(hash) {
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw Error('复核指纹无效');
  }
  function checkDecision(id, status, note) {
    if (typeof id !== 'string' || !id.trim() || id.length > 128 || /[\x00-\x1f\x7f]/.test(id) ||
        Object.hasOwn(Object.prototype, id) || id === 'prototype') throw Error('复核项标识无效');
    if (status !== 'accepted' && status !== 'rejected') throw Error('复核状态无效');
    if (typeof note !== 'string' || note.length > maxNoteLength || note.includes('\0')) {
      throw Error('复核备注无效或超过 ' + maxNoteLength + ' 字');
    }
  }
  function checkSize(text) {
    if (typeof text !== 'string') throw Error('请提供 JSON 文本');
    if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) throw Error('复核文件上限 16 MiB');
  }
  function serialize(hash, decisions) {
    checkHash(hash);
    const isMap = decisions instanceof Map;
    if (!isMap && !isRecord(decisions)) throw Error('复核记录格式错误');
    const records = [];
    for (const [id, item] of isMap ? decisions : Object.entries(decisions)) {
      if (records.length >= maxDecisions) throw Error('复核项数量超限');
      if (!hasFields(item, ['status', 'note'])) throw Error('复核记录字段错误');
      const {status, note} = item;
      checkDecision(id, status, note);
      records.push({id, status, note});
    }
    records.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const text = JSON.stringify({format, version, fingerprint: hash, decisions: records});
    checkSize(text);
    return text;
  }

  // JSON.parse silently retains just the last occurrence of duplicate keys.
  // Once the exact shape is checked, any extra key separator means a duplicate.
  function keyCount(text) {
    let quoted = false, count = 0;
    for (let i = 0; i < text.length; i++) {
      if (quoted && text[i] === '\\') i++;
      else if (text[i] === '"') quoted = !quoted;
      else if (!quoted && text[i] === ':') count++;
    }
    return count;
  }

  // This prevents accidental cross-imports, not deliberate edits or forgery.
  // Caller replaces its in-memory state only after the entire file validates.
  function restore(text, hash, allowedIds) {
    checkHash(hash);
    checkSize(text);
    let file;
    try { file = JSON.parse(text); }
    catch { throw Error('复核文件不是有效的 JSON'); }
    if (!hasFields(file, ['format', 'version', 'fingerprint', 'decisions']) || file.format !== format ||
        file.version !== version || !Array.isArray(file.decisions) || file.decisions.length > maxDecisions) {
      throw Error('复核文件格式、版本或记录数量不正确');
    }
    checkHash(file.fingerprint);
    if (file.fingerprint !== hash) throw Error('原始表格、列映射、对账截止日或其他设置与复核文件不一致');
    if (typeof allowedIds === 'string' || typeof allowedIds?.[Symbol.iterator] !== 'function') throw Error('缺少可复核项');
    const allowed = new Set(allowedIds), result = {};
    for (const item of file.decisions) {
      if (!hasFields(item, ['id', 'status', 'note'])) throw Error('复核记录字段错误');
      const {id, status, note} = item;
      checkDecision(id, status, note);
      if (!allowed.has(id) || Object.hasOwn(result, id)) throw Error('存在未知或重复的复核项');
      result[id] = {status, note};
    }
    if (keyCount(text) !== 4 + 3 * file.decisions.length) throw Error('复核文件包含重复字段');
    return result;
  }

  return {fingerprint, serialize, restore, maxBytes, maxNoteLength};
});
