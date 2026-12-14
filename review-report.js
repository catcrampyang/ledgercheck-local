(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./reconcile'));
  else root.LedgerReport = factory(root.LedgerCheck);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (L) {
  'use strict';
  const HEADERS=['范围','原始状态','候选编号','人工结论','复核备注','规则依据',
    '左表行号','左日期','左编号','左逐笔金额','左金额合计','左摘要',
    '右表行号','右日期','右编号','右逐笔金额','右金额合计','右摘要','差额(左−右)'];
  const quote=x=>'"'+String(x??'').replace(/"/g,'""')+'"';
  function group(rows){
    if(!rows.length)return {columns:Array(6).fill(''),sum:null};
    const cells=key=>L.protect(rows.map(x=>String(x[key]??'')).join('\n'));
    const sum=rows.every(x=>typeof x.cents==='bigint')?rows.reduce((v,x)=>v+x.cents,0n):null;
    const amounts=rows.map(x=>typeof x.cents==='bigint'?L.money(x.cents):x.rawAmount??'');
    return {columns:[
      rows.map(x=>x.line).join('、'),cells('iso'),cells('id'),
      rows.length===1&&sum!==null?amounts[0]:L.protect(amounts.join('\n')),sum===null?'':L.money(sum),cells('memo')
    ],sum};
  }
  function exportCsv(rows,proposals,decisions,suggestionId){
    const read=(id)=>!id?null:decisions instanceof Map?decisions.get(id):Object.hasOwn(decisions||{},id)?decisions[id]:null;
    function item(scope,label,id,reason,left,right){
      const a=group(left),b=group(right),d=read(id);
      const answer=id?({accepted:'已采纳',rejected:'已排除'}[d?.status]??'待人工复核'):'';
      return [scope,label,L.protect(id),answer,L.protect(d?.note),L.protect(reason),...a.columns,...b.columns,
        a.sum!==null&&b.sum!==null?L.money(a.sum-b.sum):''];
    }
    const base=rows.map(r=>item('基础结果',L.labels[r.status],r.status==='suggested'&&suggestionId?suggestionId(r):'',r.reason,r.left?[r.left]:[],r.right?[r.right]:[]));
    const split=proposals.map(p=>item('拆并候选（与基础结果行号重叠）','拆并候选',p.id,p.reason,p.left,p.right));
    return '\ufeff'+[HEADERS,...base,...split].map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n';
  }
  return {exportCsv};
});
