(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./reconcile'));
  else root.LedgerControls = factory(root.LedgerCheck);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (L) {
  'use strict';
  const keys=['left','right'];
  const scope='仅按有效行统计日期和金额；无效行剔除，疑似重复行仍逐笔计入，不叠加拆并建议。';
  const basis='正额、负额和控制净额按原表符号，不推断借贷方向。净额一致不代表逐笔一致。';
  const repeats='重复编号含无效行，不计空编号。疑似重复指有效行的日期、金额、所选编号及备注相同；两类可能重叠。';
  function groups(rows,key){
    const index=new Map();
    for(const row of rows){
      const k=key(row);
      if(!k)continue;
      if(!index.has(k))index.set(k,[]);
      index.get(k).push(row.line);
    }
    return Array.from(index.values()).filter(g=>g.length>1)
      .map(g=>g.sort((a,b)=>a-b)).sort((a,b)=>a[0]-b[0]);
  }
  // Sum the normalized source once, never the result list or the review candidates.
  function scan({valid,invalid},inverted){
    const dates=new Set();
    let positive=0n,negative=0n,first=null,last=null;
    for(const r of valid){
      dates.add(r.iso);
      if(first===null||r.iso<first)first=r.iso;
      if(last===null||r.iso>last)last=r.iso;
      const amount=inverted?-r.cents:r.cents;
      if(amount>0n)positive+=amount;
      else negative+=amount;
    }
    const net=valid.length?positive+negative:null;
    return {
      count:valid.length,invalid:invalid.map(r=>r.line),dates,first,last,positive,negative,net,
      compared:net===null?null:inverted?-net:net,inverted,
      ids:groups([...valid,...invalid],r=>r.id.trim()),
      same:groups(valid,r=>JSON.stringify([r.iso,String(r.cents),r.id,r.memo]))
    };
  }
  function analyze(data){
    const left=scan(data.left,false),right=scan(data.right,!!data.params?.invert);
    let overlap=0;
    for(const iso of left.dates)if(right.dates.has(iso))overlap++;
    const missing=!left.count||!right.count;
    const period=missing?'有表无有效行，无法比较期间':
      left.last<right.first||right.last<left.first?'日期范围不相交，请核对期间':
      overlap===0?'日期范围相交，但没有共同发生日':'共同发生日 '+overlap+' 天';
    const gap=missing?null:left.compared-right.compared;
    return {left,right,period,gap};
  }
  // A total of 30,000 valid 24-digit amounts can require up to 29 integer digits.
  function parseNet(text){
    let raw=text.trim();
    if(/^\(.+\)$/.test(raw))raw='-'+raw.slice(1,-1).trim();
    if(raw.length>42)throw Error('净额过长');
    const m=/^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(raw);
    if(!m)throw Error('净额格式不正确');
    const d=m[2].replace(/,/g,'');
    if(d.length>29)throw Error('净额超过 29 位整数');
    return (m[1]==='-'?-1n:1n)*(BigInt(d)*100n+BigInt((m[3]||'').padEnd(2,'0')));
  }
  function checkNet(side,text=''){
    if(!side.count)return {status:'empty',message:'无有效行，无法核对'};
    if(!text.trim())return {status:'skip',message:'未填写'};
    let expected;
    try{expected=parseNet(text);}
    catch{return {status:'error',message:'请填写有效净额，最多 29 位整数、两位小数。'};}
    const difference=side.net-expected;
    const message=(difference===0n?'有效行净额一致':'有效行净额 − 控制净额 = '+L.money(difference))+
      (side.invalid.length?'（另有 '+side.invalid.length+' 行未计入）':'');
    return {status:difference===0n?'equal':'different',message,expected,difference};
  }
  function sample(groups){
    if(!groups.length)return '0';
    return groups.length+' 组 · 首组行 '+groups[0].slice(0,4).join('、')+(groups[0].length>4?'…':'');
  }
  function metrics(a){
    const row=(name,get)=>[name,...keys.map(k=>get(a[k]))];
    return [
      row('有效日期范围',s=>s.count?s.first+' 至 '+s.last:'—'),
      row('实际发生天数',s=>s.dates.size),
      row('有效行数',s=>s.count),
      row('无效行数',s=>s.invalid.length+(s.invalid.length?' · 起始行 '+s.invalid[0]:'')),
      row('重复编号',s=>sample(s.ids)),row('疑似重复',s=>sample(s.same)),
      row('原表正额合计',s=>s.count?L.money(s.positive):'—'),
      row('原表负额合计',s=>s.count?L.money(s.negative):'—'),
      row('原表净额',s=>L.money(s.net)||'—'),
      row('对账净额',s=>L.money(s.compared)||'—')
    ];
  }
  function direction(a){return a.right.inverted?'右表已取反，仅影响对账净额和净差。':'右表未取反。';}
  function exportCsv(a,values={}){
    const checks=keys.map(k=>checkNet(a[k],values[k]));
    if(checks.some(c=>c.status==='error'))throw Error('请更正控制净额后再导出。');
    const lines=[
      ['项目','左表','右表','说明'],
      ...metrics(a).map(r=>[...r,'']),
      ['期间比较','','',a.period],
      ['对账净差（左减右）','','',L.money(a.gap)||'无法比较'],
      ['控制净额',...checks.map(c=>L.money(c.expected)),'按原表符号填写'],
      ['原表净额减控制净额',...checks.map(c=>L.money(c.difference)),''],
      ['控制结果',...checks.map(c=>c.message),''],
      ['统计口径','','',direction(a)+scope+basis],
      ['检查口径','','',repeats]
    ];
    // No source identifiers, memos, raw cells or unparsed inputs in this file.
    for(const [i,key] of keys.entries()){
      const issue=(label,note,line)=>lines.push([label,i?'':line,i?line:'',note]);
      for(const line of a[key].invalid)issue('无效行','来源行号，未计入合计',line);
      for(const [label,groups] of [['重复编号',a[key].ids],['疑似重复',a[key].same]]){
        for(const group of groups)for(const line of group)issue(label,'来源行号，同组首行 '+group[0],line);
      }
    }
    const quote=v=>'"'+String(v).replace(/"/g,'""')+'"';
    return '\ufeff'+lines.map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n';
  }
  function mount({host,download,notify}){
    const el=(tag,text='',cls='')=>{
      const e=document.createElement(tag);e.textContent=text;
      if(cls)e.className=cls;
      return e;
    };
    function refresh(data){
      host.replaceChildren();
      if(!data)return;
      const a=analyze(data),sides=[a.left,a.right];
      const total=field=>sides.reduce((sum,s)=>sum+s[field].length,0);
      const detail=el('details','','control-checks');
      const gap=a.gap===null?'无法比较净额':'有效行对账净差（左 − 右） '+L.money(a.gap);
      const headline=gap+' · 无效 '+total('invalid')+' 行 · 重复编号 '+total('ids')+' 组 · 疑似重复 '+total('same')+' 组';
      const summary=el('summary',headline+' · '+a.period+'　查看及核对');
      detail.append(summary,el('p',direction(a)+scope,'help'));
      const wrap=el('div','','table-wrap'),table=el('table');
      wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','导入检查明细，可横向滚动');
      const head=table.createTHead().insertRow();
      for(const text of ['核对项','左表','右表']){
        const th=el('th',text);th.scope='col';head.append(th);
      }
      const body=table.createTBody();
      for(const [name,l,r] of metrics(a)){
        const th=el('th',name);th.scope='row';
        body.insertRow().append(th,el('td',l),el('td',r));
      }
      wrap.append(table);
      detail.append(wrap,el('p',repeats,'help'),
        el('h3','与原系统核对发生净额（选填）'),
        el('p','填写同一期间的发生净额，不是期末余额。'+basis+' 输入仅本次有效，不随复核进度保存。','help'));
      const columns=el('div','','columns'),inputs={};
      for(const [i,k] of keys.entries()){
        const box=el('div','','entries'),label=el('label',(i?'右':'左')+'表控制净额 '),input=el('input'),out=el('p');
        inputs[k]=input;
        input.id=k+'ControlNet';input.autocomplete='off';input.disabled=!a[k].count;
        input.placeholder='例如 -250.80';input.spellcheck=false;input.size=14;
        out.id=input.id+'Status';out.setAttribute('role','status');
        input.setAttribute('aria-describedby',out.id);
        function update(){
          const c=checkNet(a[k],input.value);out.textContent=c.message;
          input.setAttribute('aria-invalid',String(c.status==='error'));
        }
        input.addEventListener('input',update);update();
        label.append(input);box.append(label,out);columns.append(box);
      }
      const bar=el('div','','bar toolbar'),button=el('button','导出检查表 CSV');
      button.type='button';
      button.addEventListener('click',()=>{
        for(const k of keys){
          if(checkNet(a[k],inputs[k].value).status==='error'){inputs[k].focus();return;}
        }
        try{download(exportCsv(a,{left:inputs.left.value,right:inputs.right.value}),'ledgercheck-controls.csv');}
        catch(e){notify(e.message);}
      });
      bar.append(button,el('span','含净额及全部无效、重复编号和疑似重复行号，不含交易编号与备注。','help'));
      detail.append(columns,bar);host.append(detail);
    }
    return {refresh};
  }
  return {analyze,checkNet,exportCsv,mount};
});
