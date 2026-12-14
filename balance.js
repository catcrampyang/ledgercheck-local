(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./reconcile'));
  else factory(root.LedgerCheck).mount();
})(globalThis, function (L) {
  'use strict';
  // Only confirmed timing items: the missing entry changes the opposite side.
  const categories = {
    bookIn:  {label:'企业已收，银行未收', source:'企业', target:'bank', sign: 1n},
    bookOut: {label:'企业已付，银行未付', source:'企业', target:'bank', sign:-1n},
    bankIn:  {label:'银行已收，企业未收', source:'银行', target:'book', sign: 1n},
    bankOut: {label:'银行已付，企业未付', source:'银行', target:'book', sign:-1n}
  };
  const sides = {bank:'银行对账单',book:'企业日记账'};
  const sample = {
    asOf:'2026-10-31',bank:'10000',book:'10855',
    lines:[
      {kind:'bookIn',date:'2026-10-31',amount:'1200',ref:'记-1031-01',reason:'月末收款，银行次日入账'},
      {kind:'bookOut',date:'2026-10-30',amount:'300',ref:'记-1030-02',reason:'已开转账支票，尚未兑付'},
      {kind:'bankIn',date:'2026-10-31',amount:'50',ref:'银-521',reason:'银行结息，企业尚未登记'},
      {kind:'bankOut',date:'2026-10-31',amount:'5',ref:'银-522',reason:'银行扣费，企业尚未登记'}
    ]
  };
  function calculate({asOf,bank,book,lines}) {
    const errors = [];
    function read(field, parse, message) {
      try { return parse(); }
      catch { errors.push({field,message}); return null; }
    }
    const date = read('asOf',()=>L.date(asOf)[0],'请填写有效的截止日。');
    const opening = {
      bank:read('bank',()=>L.amount(bank),'请填写有效的银行期末余额。'),
      book:read('book',()=>L.amount(book),'请填写有效的企业期末余额。')
    };
    const totals = {bookIn:0n,bookOut:0n,bankIn:0n,bankOut:0n};
    const refs = new Map();
    const details = lines.map((line,i)=>{
      const issue = (field,message)=>errors.push({field:i+'.'+field,message:'第 '+(i+1)+' 项：'+message});
      const kind = line.kind;
      const meta = Object.hasOwn(categories,kind) ? categories[kind] : null;
      if (!meta) issue('kind','请选择未达类别。');
      const occurred = read(i+'.date',()=>L.date(line.date)[0],'第 '+(i+1)+' 项：请填写有效的发生日期。');
      if (occurred && date && occurred>date) issue('date','发生日期不得晚于截止日。');
      const cents = read(i+'.amount',()=>L.amount(line.amount),'第 '+(i+1)+' 项：金额须为正数，最多两位小数。');
      if (cents!==null && cents<=0n) issue('amount','金额须大于零，收付方向由类别决定。');
      const ref = line.ref.trim(), reason = line.reason.trim();
      if (!ref || /[\p{Cc}\p{Cf}]/u.test(ref)) issue('ref','请填写来源编号，必要时带行号。');
      if (!reason || /[\p{Cc}\p{Cf}]/u.test(reason)) issue('reason','请说明未达原因。');
      if (meta && ref) {
        const key = meta.source+':'+ref.normalize('NFKC').trim();
        if (refs.has(key)) issue('ref','与第 '+refs.get(key)+' 项的同侧来源编号重复，请核对或补充行号。');
        else refs.set(key,i+1);
      }
      if (meta && cents!==null) totals[kind] += cents;
      return {kind,date:occurred,cents,ref,reason};
    });
    // Do not expose partial, apparently balanced totals when any evidence is incomplete.
    if (errors.length) return {errors};
    const adjusted = {
      bank:opening.bank+totals.bookIn-totals.bookOut,
      book:opening.book+totals.bankIn-totals.bankOut
    };
    return {errors,asOf:date,opening,totals,adjusted,details,gap:adjusted.bank-adjusted.book};
  }
  function summary(result,side) {
    const lines = [['期末原余额',result.opening[side]]];
    for (const [kind,meta] of Object.entries(categories)) {
      if (meta.target===side) lines.push([(meta.sign===1n?'加：':'减：')+meta.label,result.totals[kind]]);
    }
    lines.push(['调节后余额',result.adjusted[side]]);
    return lines;
  }
  function exportCsv(result) {
    if (result.errors.length) throw Error('请先补全调节表。');
    const rows = [['截止日','区块','调节对象','项目','金额','发生日期','来源编号','未达原因']];
    for (const [side,title] of Object.entries(sides)) {
      for (const [item,cents] of summary(result,side)) {
        rows.push([result.asOf,'汇总',title,item,L.money(cents),'','','']);
      }
    }
    rows.push([result.asOf,'试算','','调节后差额（银行减企业）',L.money(result.gap),'','','试算等额不代表已结账；汇总与明细不可重复相加']);
    for (const line of result.details) {
      const meta = categories[line.kind];
      rows.push([result.asOf,'明细',sides[meta.target],(meta.sign===1n?'加：':'减：')+meta.label,
        L.money(line.cents),line.date,L.protect(line.ref),L.protect(line.reason)]);
    }
    const quote = x=>'"'+x.replace(/"/g,'""')+'"';
    return '\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n';
  }
  function mount() {
    const $ = id=>document.getElementById(id);
    const el = (tag,text='')=>{const node=document.createElement(tag);node.textContent=text;return node;};
    const fields = {asOf:$('balanceDate'),bank:$('bankBalance'),book:$('bookBalance')};
    const host = $('balanceLines'), status = $('trialStatus'), output = $('trialOutput');
    let dirty=false;
    const discard = ()=>!dirty||confirm('当前调节表的修改尚未导出，确定放弃？');
    function lineFields(row) {
      return Object.fromEntries(Array.from(row.querySelectorAll('[name]'),node=>[node.name,node]));
    }
    const values = inputs=>Object.fromEntries(Object.entries(inputs).map(([name,input])=>[name,input.value]));
    function render() {
      const rows = Array.from(host.children);
      const lines = rows.map((row,i)=>{
        row.querySelector('legend').textContent='未达项 '+(i+1);
        row.querySelector('button').setAttribute('aria-label','删除未达项 '+(i+1));
        return lineFields(row);
      });
      const result = calculate({...values(fields),lines:lines.map(values)});
      output.replaceChildren();
      output.hidden=$('balanceExport').disabled=!!result.errors.length;
      for(const node of document.querySelectorAll('[aria-invalid]')) node.removeAttribute('aria-invalid');
      if (result.errors.length) {
        status.dataset.state='issue';
        status.textContent='暂不能试算 · '+result.errors[0].message+'（共 '+result.errors.length+' 处待处理）';
        if (dirty) for (const {field} of result.errors) {
          const [i,name] = field.split('.');
          (name?lines[i][name]:fields[field]).setAttribute('aria-invalid','true');
        }
        return result;
      }
      status.dataset.state=result.gap===0n?'equal':'issue';
      status.textContent=result.asOf+' · '+lines.length+' 项 · 调节后差额 '+L.money(result.gap)+
        (result.gap===0n?'（试算等额，仍需复核）':'（尚有差额，请核查）');
      for (const [side,title] of Object.entries(sides)) {
        const box = el('div');box.className='entries';box.append(el('h3',title));
        for (const [label,cents] of summary(result,side)) {
          const row = el('div');row.className='entry';
          row.append(el('span',label),el('b',L.money(cents)));box.append(row);
        }
        output.append(box);
      }
      return result;
    }
    function changed(){dirty=true;render();}
    function addLine(data={}) {
      const row=el('fieldset');row.className='adjustment';row.append(el('legend'));
      for (const [key,title] of Object.entries({kind:'未达类别',date:'发生日期',amount:'金额（正数）',ref:'来源编号 / 行号',reason:'未达原因'})) {
        const label=el('label',title);
        const field=el(key==='kind'?'select':'input');
        field.name=key;field.required=true;field.autocomplete='off';
        if (key==='kind') {
          field.add(new Option('请选择类别',''));
          for (const [code,meta] of Object.entries(categories)) field.add(new Option(meta.label,code));
        } else if (key==='date') {
          field.type='date';field.min='1900-01-01';field.max='9999-12-31';
        } else if (key==='amount') field.inputMode='decimal';
        else field.maxLength=key==='ref'?160:500;
        field.value=data[key]||'';label.append(field);row.append(label);
      }
      const remove=el('button','删除');
      remove.addEventListener('click',()=>{
        if (Object.values(lineFields(row)).some(f=>f.value)&&!confirm('确定删除这笔未达项？'))return;
        row.remove();changed();$('addBalanceLine').focus();
      });
      row.append(remove);host.append(row);
      return row;
    }
    function replace(data) {
      if (!discard())return;
      for (const [name,input] of Object.entries(fields)) input.value=data[name]||'';
      host.replaceChildren();data.lines.forEach(addLine);dirty=false;render();
    }
    document.querySelector('main').addEventListener('input',changed);
    $('balanceDemo').addEventListener('click',()=>replace(sample));
    $('balanceClear').addEventListener('click',()=>replace({lines:[]}));
    $('addBalanceLine').addEventListener('click',()=>{const line=addLine();changed();line.querySelector('select').focus();});
    $('balanceExport').addEventListener('click',()=>{
      const result=render();
      if (result.errors.length)return;
      const a=el('a');
      a.href=URL.createObjectURL(new Blob([exportCsv(result)],{type:'text/csv;charset=utf-8'}));
      a.download='ledgercheck-balance-'+result.asOf+'.csv';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      dirty=false;
    });
    window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true;}});
    render();
  }
  return {calculate,exportCsv,mount,sample};
});
