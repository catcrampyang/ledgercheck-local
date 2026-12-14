(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LedgerCheck = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const dayMs = 86400000;
  const maxRows = 30000;
  const aliases = {
    date: ['date','bookingdate','transactiondate','paymentdate','日期','交易日期','入账日期','记账日期'],
    amount: ['amount','netamount','signedamount','交易金额','记账金额','金额','发生额'],
    id: ['id','reference','transactionid','referenceid','交易编号','单据号','流水号','凭证号'],
    memo: ['memo','description','summary','摘要','备注','交易摘要','说明'],
  };
  const norm = (x) => x.trim().toLowerCase().replace(/[\s_-]/g, '');
  function parse(text) {
    text = text.replace(/^\uFEFF/, '');
    // Determine delimiter from the first nonempty logical CSV row.
    let quote=false, hasData=false, counts={ ',':0, '\t':0, ';':0 };
    for (let i=0;i<text.length;i++) {
      const x=text[i];
      if(x==='"'){quote=!quote;continue;}
      if(quote){if(x.trim())hasData=true;continue;}
      if(x==='\r'||x==='\n'){
        if(hasData)break;
        counts={ ',':0, '\t':0, ';':0 };
      }else if(Object.hasOwn(counts,x))counts[x]++;
      else if(x.trim())hasData=true;
    }
    const sep = Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];
    let rows=[],row=[],value='',inside=false,closed=false,line=1,start=1;
    const cell=()=>{if(row.length>=256) throw Error('每行最多 256 列，起始行 '+start);row.push(value);value='';closed=false;};
    const end=()=>{cell();if(row.some(x=>x.trim())){rows.push({line:start,cells:row});if(rows.length>maxRows+1) throw Error('每份文件最多 '+maxRows+' 条记录');}row=[];};
    for (let i=0;i<text.length;i++) {
      let ch=text[i];
      if(inside){
        if(ch==='"' && text[i+1]==='"'){value+='"';i++;}
        else if(ch==='"'){inside=false;closed=true;}
        else {value+=ch;if(ch==='\n'||(ch==='\r'&&text[i+1]!=='\n')) line++;}
      }else if(ch===sep){cell();}
      else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n') i++;end();line++;start=line;}
      else if(ch==='"' && !value && !closed){inside=true;}
      else if(closed || ch==='"'){throw Error('CSV 引号格式错误，行 '+line);}
      else{value+=ch;}
    }
    if(inside) throw Error('CSV 引号未闭合，起始行 '+start);
    end();
    if(rows.length<1) throw Error('CSV 是空的');
    if(rows.length>maxRows+1) throw Error('每份文件最多 '+maxRows+' 条记录');
    return {headers:rows.shift().cells, rows, delimiter:sep};
  }
  function amount(input) {
    let raw=input.trim();
    if(/^\(.+\)$/.test(raw)) raw='-'+raw.slice(1,-1).trim();
    if(raw.length>36) throw Error('金额超过 24 位整数的上限');
    const m=/^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(raw);
    if(!m) throw Error('金额必须是带正负号的数字（最多两位小数）');
    const digits=m[2].replace(/,/g,'');
    if(digits.length>24) throw Error('金额超过 24 位整数的上限');
    const units=BigInt(digits)*100n+BigInt((m[3]||'').padEnd(2,'0'));
    return m[1]==='-'?-units:units;
  }
  function date(input) {
    let raw=input.trim();
    const timestamp=/^(.+?)[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/.exec(raw);
    if(timestamp){
      if(+timestamp[2]>23||+timestamp[3]>59||+(timestamp[4]||0)>59) throw Error('无效的日历日期或时间');
      raw=timestamp[1];
    }
    const compact=/^(\d{4})(\d{2})(\d{2})$/.exec(raw);
    if(compact) raw=[compact[1],compact[2],compact[3]].join('-');
    const m=/^(\d{4})([-/年])(\d{1,2})([-/月])(\d{1,2})(日)?$/.exec(raw);
    if(!m||Number(m[1])<1900|| (m[2]==='年' ? m[4]!=='月' : m[2]!==m[4]||m[6])) throw Error('日期请用 YYYY-MM-DD、YYYY/MM/DD 或 YYYYMMDD');
    const y=+m[1],mo=+m[3],d=+m[5], stamp=Date.UTC(y,mo-1,d),check=new Date(stamp);
    if(check.getUTCMonth()!==mo-1||check.getUTCDate()!==d||check.getUTCFullYear()!==y) throw Error('无效的日历日期');
    return [check.toISOString().slice(0,10),stamp/dayMs];
  }
  const autoMap = (headers) => Object.fromEntries(Object.entries(aliases).map(([k,v])=>[k,headers.findIndex(h=>v.includes(norm(h)))]));
  function normalize(doc,map,{invert=false}={}) {
    for(const k of ['date','amount']) if(!Number.isInteger(map[k])||map[k]<0||map[k]>=doc.headers.length) throw Error('请选择日期列和金额列');
    const use=['date','amount','id','memo'].map(k=>map[k]).filter(i=>i>=0);
    if(new Set(use).size!==use.length) throw Error('同一列不能同时分配给两个字段');
    const valid=[], invalid=[];
    for(const r of doc.rows) {
      try {
        if(r.cells.length!==doc.headers.length) throw Error('列数与表头不一致');
        const get=k=>r.cells[map[k]]||'';
        const [iso,day]=date(get('date')), cents=amount(get('amount'))*(invert?-1n:1n);
        valid.push({line:r.line,iso,day,cents,id:get('id').trim(),memo:get('memo').trim()});
      } catch(e){
        invalid.push({line:r.line,id:r.cells[map.id]||'',memo:r.cells[map.memo]||'',iso:r.cells[map.date]||'',rawAmount:r.cells[map.amount]||'',error:e.message});
      }
    }
    return {valid,invalid};
  }
  function match(a,b,tolerance=2){
    if(!Number.isInteger(tolerance)||tolerance<0||tolerance>30) throw Error('日期窗口须是 0–30 的整数');
    const output=[];
    const add=(status,l,r,reason)=>output.push({status,left:l||null,right:r||null,reason});
    a.invalid.forEach(x=>add('invalid_left',x,null,x.error));b.invalid.forEach(x=>add('invalid_right',null,x,x.error));
    const x=a.valid,y=b.valid;
    function index(xs){const m=new Map();for(const q of xs){if(!q.id)continue;let ar=m.get(q.id);if(!ar)m.set(q.id,ar=[]);ar.push(q);}return m;}
    const ix=index(x),iy=index(y),used=new Set();
    // If one occurrence of an ID is malformed, a valid occurrence must not silently match.
    const invalidIds=new Set([...a.invalid,...b.invalid].map(q=>q.id.trim()).filter(Boolean));
    for(const id of new Set([...ix.keys(),...iy.keys()])){
      const l=ix.get(id)||[],r=iy.get(id)||[];
      if(l.length>1||r.length>1||invalidIds.has(id)){
        l.forEach(q=>{used.add(q);add('duplicate',q,null,'编号重复或关联了无效行，整组留待复核');});
        r.forEach(q=>{used.add(q);add('duplicate',null,q,'编号重复或关联了无效行，整组留待复核');});
      } else if(l.length&&r.length){
        const [p]=l,[q]=r;used.add(p);used.add(q);
        const issues=[];
        if(p.cents!==q.cents) issues.push('金额不一致');
        if(Math.abs(p.day-q.day)>tolerance) issues.push('日期超出窗口');
        add(issues.length?'conflict':'matched',p,q,issues.length?issues.join('；'):'唯一编号一致、金额相等且日期在窗口内');
      }
    }
    const left=x.filter(q=>!used.has(q)),right=y.filter(q=>!used.has(q));
    function buckets(rows){
      const m=new Map();
      for(const q of rows){
        const k=q.cents+':'+q.day;
        let z=m.get(k);
        if(!z)m.set(k,z={count:0,blank:0,first:null,firstBlank:null});
        z.count++;if(!z.first)z.first=q;
        if(!q.id){z.blank++;if(!z.firstBlank)z.firstBlank=q;}
      }
      return m;
    }
    function scan(q,m){
      let total=0,first=null;
      for(let d=q.day-tolerance;d<=q.day+tolerance;d++){
        const z=m.get(q.cents+':'+d);
        if(z){total+=q.id?z.blank:z.count;first ||= q.id?z.firstBlank:z.first;}
      }
      return {total,first};
    }
    const lm=buckets(left),rm=buckets(right);
    for(const p of left){
      const f=scan(p,rm);
      if(f.total===1&&scan(f.first,lm).total===1){
        used.add(p);used.add(f.first);add('suggested',p,f.first,'同额、日期在窗口内且双向唯一；没有共同编号，需确认');
      } else add(f.total?'ambiguous_left':'left_only',p,null,f.total?'候选不唯一（可能是反向候选重复）':'未找到符合规则的对侧记录');
    }
    for(const q of right) if(!used.has(q)){
      const f=scan(q,lm);
      add(f.total?'ambiguous_right':'right_only',null,q,f.total?'候选不唯一（可能是反向候选重复）':'未找到符合规则的对侧记录');
    }
    return output;
  }
  function money(n){
    if(n===undefined||n===null) return '';
    const sign=n<0n?'-':'', v=n<0n?-n:n;
    return sign+(v/100n)+'.'+String(v%100n).padStart(2,'0');
  }
  const labels={matched:'编号匹配',suggested:'待确认',conflict:'编号有差异',duplicate:'编号冲突',invalid_left:'左表无效行',invalid_right:'右表无效行',left_only:'仅左表',right_only:'仅右表',ambiguous_left:'左表多候选',ambiguous_right:'右表多候选'};
  function protect(x){
    x=String(x??'');
    return /^[\s\u200b\ufeff]*[=+\-@＝＋－＠]/u.test(x) || /^[\t\r\n]/.test(x) ? "'"+x : x;
  }
  function exportCsv(rows){
    const esc=(x)=>'"'+String(x).replace(/"/g,'""')+'"';
    const headers=['状态','原因','左行号','左日期','左编号','左金额','左备注','右行号','右日期','右编号','右金额','右备注','差额(左−右)'];
    function side(q) {return q?[q.line,protect(q.iso),protect(q.id),q.error?protect(q.rawAmount):money(q.cents),protect(q.memo)]:Array(5).fill('');}
    const detail=rows.map(({status,left,right,reason})=>[labels[status],reason,...side(left),...side(right),left?.cents!==undefined&&right?.cents!==undefined?money(left.cents-right.cents):'']);
    return '\ufeff'+[headers,...detail].map(x=>x.map(esc).join(',')).join('\r\n')+'\r\n';
  }
  return {parse,amount,date,autoMap,normalize,match,exportCsv,labels,money,protect};
});
