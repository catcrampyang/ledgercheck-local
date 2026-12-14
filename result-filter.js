(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports=factory(require('./reconcile.js'));
  else root.LedgerResultFilter=factory(root.LedgerCheck);
})(globalThis, function (L) {
  'use strict';
  function filter(rows,{status='',query='',from='',to=''}={}) {
    try {
      const first=from?L.date(from)[1]:-Infinity;
      const last=to?L.date(to)[1]:Infinity;
      if(first>last) return {rows:[],error:'起始日期不能晚于截止日期。'};
      const term=query.trim().toLowerCase();
      return {rows:rows.filter(row=>{
        if(status&&row.status!==status) return false;
        if(!term&&!from&&!to) return true;
        return [row.left,row.right].some(q=>{
          if(!q) return false;
          if((from||to)&&(!Number.isInteger(q.day)||q.day<first||q.day>last)) return false;
          return !term||[q.id,q.memo].some(v=>(v||'').toLowerCase().includes(term));
        });
      }),error:''};
    } catch {
      return {rows:[],error:'请输入有效的日期范围。'};
    }
  }
  return {filter};
});
