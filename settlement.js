(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./reconcile'));
  else{
    root.LedgerSettlement=factory(root.LedgerCheck);
    root.LedgerSettlement.mount();
  }
})(globalThis,function(L){
  'use strict';
  const headers={channel:'批次号,明细号,类型,金额',bank:'批次号,流水号,金额'};
  const source={channel:'渠道',bank:'银行'};
  const types=['收款','退款','手续费','退还手续费'];
  const labels={gap:'金额有差',channel:'仅渠道',bank:'仅银行',invalid:'数据异常',pending:'待查归属',equal:'金额相等'};
  const advice={
    gap:'核对退款、手续费和实际到账笔数',channel:'查银行是否跨期到账或缺少流水',bank:'核实渠道明细是否漏导或批次号填错',
    invalid:'修正异常源行后重新核对',pending:'先补齐无有效批次号的行',equal:'按业务凭证复核'
  };
  const demo={
    channel:headers.channel+'\nA-1031,A01,收款,1000.00\nA-1031,A02,退款,100.00\nA-1031,A03,手续费,6.00\nA-1031,A04,退还手续费,0.60\nB-1101,B01,收款,500.00\nC-1101,C01,收款,120.00\nD-1102,D01,收款,30.00\nD-1102,D01,收款,30.00\n',
    bank:headers.bank+'\nA-1031,T01,894.59\nB-1101,T02,350.00\nB-1101,T03,150.00\nD-1102,T04,60.00\nE-1103,T05,56.20\n'
  };
  function parse(text,side){
    const doc=L.parse(text);
    const cols=headers[side].split(',');
    if(doc.headers.length!==cols.length||doc.headers.some((v,i)=>v!==cols[i]))
      throw Error('请按模板的列名及顺序整理：'+headers[side]);
    return doc.rows;
  }
  function identifier(value){
    const s=(value||'').trim();
    return s.length<=128&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)?s:'';
  }
  function records(rows,side){
    const channel=side==='channel';
    const idLabel=channel?'明细号':'流水号';
    const counts=new Map();
    // Count even malformed rows: a duplicate must block every associated batch.
    const parsed=rows.map(({line,cells})=>{
      const batch=identifier(cells[0]),id=identifier(cells[1]);
      const issues=[];
      if(!batch)issues.push('批次号为空或无效');
      if(!id)issues.push(idLabel+'为空或无效');
      else counts.set(id,(counts.get(id)||0)+1);
      const kind=channel?types.indexOf((cells[2]||'').trim()):-1;
      let cents=null;
      if(cells.length!==(channel?4:3))issues.push('列数与模板不符');
      else if(channel&&kind<0)issues.push('类型不在模板的四类内');
      else{
        try{
          const raw=L.amount(cells[channel?3:2]);
          if(channel&&raw<0n)issues.push('渠道金额不能为负');
          else cents=kind===1||kind===2?-raw:raw;
        }catch(e){issues.push(e.message);}
      }
      return {line,batch,id,side,kind,cents,issues};
    });
    for(const r of parsed)if(counts.get(r.id)>1)r.issues.push(idLabel+'重复');
    return parsed;
  }
  function compare(channel,bank){
    if(!channel.length&&!bank.length)throw Error('两表都没有数据，请检查导入范围。');
    const groups=new Map();
    let unknown=0;
    for(const side of ['channel','bank']){
      for(const r of records(side==='channel'?channel:bank,side)){
        if(!r.batch)unknown++;
        if(!groups.has(r.batch))groups.set(r.batch,{batch:r.batch,rows:[],channel:0,bank:0});
        const g=groups.get(r.batch);
        g[side]++;g.rows.push(r);
      }
    }
    const batches=Array.from(groups.values());
    for(const g of batches){
      g.errors=g.rows.reduce((n,r)=>n+Number(r.issues.length>0),0);
      if(g.errors){
        g.status='invalid';
        continue; // Never present partial sums as the settlement for a blocked batch.
      }
      const parts=[0n,0n,0n,0n];
      let actual=0n;
      for(const r of g.rows){
        if(r.side==='channel')parts[r.kind]+=r.cents;
        else actual+=r.cents;
      }
      if(g.channel){
        g.parts=parts.map(n=>n<0n?-n:n);
        g.expected=parts.reduce((sum,n)=>sum+n,0n);
      }
      if(g.bank)g.actual=actual;
      if(!g.bank||!g.channel)g.status=g.bank?'bank':'channel';
      else{
        g.gap=g.expected-actual;
        g.status=g.gap!==0n?'gap':unknown?'pending':'equal';
      }
    }
    return {batches,unknown};
  }
  const title=g=>g.batch||'未归属行（非批次）';
  const reason=g=>g.errors?g.errors+' 行异常，'+advice.invalid:advice[g.status];
  const kindName=r=>r.side==='bank'?'银行流水':types[r.kind]||'未识别';
  const csvLine=values=>values.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')+'\r\n';
  function exportCsv(result,issuesOnly=false){
    const lines=['\ufeff',csvLine(issuesOnly?
      ['批次号','状态','核查建议','来源','起始行号','明细号或流水号','类型','带符号金额','数据问题']:
      ['批次号','状态','核查建议','渠道笔数','银行笔数',...types,'应结净额','银行净额','差额（应结减银行）','全表未归属行数'])];
    for(const g of result.batches){
      const prefix=[L.protect(g.batch),labels[g.status],reason(g)];
      if(issuesOnly){
        if(g.status==='equal')continue;
        for(const r of g.rows){
          lines.push(csvLine([...prefix,source[r.side],r.line,L.protect(r.id),kindName(r),
            L.money(r.cents),r.issues.join('；')]));
        }
      }else{
        lines.push(csvLine([...prefix,g.channel,g.bank,...(g.parts?g.parts.map(L.money):['','','','']),
          L.money(g.expected),L.money(g.actual),L.money(g.gap),result.unknown]));
      }
    }
    return lines.join('');
  }
  function mount(){
    const $=id=>document.getElementById(id);
    const token={channel:0,bank:0},docs={};
    let result=null,selected=null,page=0,detailPage=0,returnTo=null,demoActive=false;
    const chunk=40;
    function download(text,name){
      const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
      const a=document.createElement('a');
      a.href=url;a.download='ledgercheck-settlement-'+name+'.csv';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    function clearOutput(){
      result=selected=returnTo=null;
      $('results').hidden=$('details').hidden=true;
      for(const id of ['notice','warning','counts','batchBody','detailBody','batchTitle','breakdown','page','detailPage'])$(id).replaceChildren();
      $('search').value=$('filter').value='';
      page=detailPage=0;
    }
    function setSide(side,rows,note){
      docs[side]=rows;
      $(side+'Note').textContent=note;
      $('compare').disabled=!docs.channel||!docs.bank;
    }
    function reset(){
      demoActive=false;clearOutput();
      for(const side of ['channel','bank']){
        token[side]++;$(side).value='';setSide(side,null,'');
      }
    }
    for(const side of ['channel','bank']){
      $(side+'Template').onclick=()=>download('\ufeff'+headers[side]+'\r\n',side+'-template');
      $(side).onchange=async e=>{
        const file=e.target.files[0];e.target.value='';
        if(!file)return;
        if(demoActive)reset(); // Never mix a real export with a synthetic counterparty.
        const request=++token[side];
        clearOutput();setSide(side,null,'正在读取…');
        try{
          if(file.size>10*1024*1024)throw Error('每份文件上限 10 MiB');
          const bytes=await file.arrayBuffer();
          if(request!==token[side])return;
          let text;
          try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
          catch{text=new TextDecoder('gb18030',{fatal:true}).decode(bytes);}
          if(text.includes('\0'))throw Error('请导出 UTF-8 或 GB18030 的文本表格。');
          const rows=parse(text,side);
          setSide(side,rows,file.name+' · '+rows.length+' 条');
        }catch(err){if(request===token[side])setSide(side,null,'未载入：'+err.message);}
      };
    }
    function el(tag,text,cls){
      const e=document.createElement(tag);
      if(text!==undefined)e.textContent=text;
      if(cls)e.className=cls;
      return e;
    }
    const money=n=>L.money(n)||'—';
    const td=t=>el('td',t);
    function paginate(items,index,details){
      const pages=Math.max(1,Math.ceil(items.length/chunk));
      $(details?'detailPrev':'prev').disabled=index===0;
      $(details?'detailNext':'next').disabled=index>=pages-1;
      $(details?'detailPage':'page').textContent=(index+1)+' / '+pages+' 页 · '+items.length+' 项';
      return items.slice(index*chunk,(index+1)*chunk);
    }
    function detail(){
      const g=selected;
      $('batchTitle').textContent=title(g)+' · '+labels[g.status];
      $('breakdown').textContent=g.parts?
        '收款 '+money(g.parts[0])+' − 退款 '+money(g.parts[1])+' − 手续费 '+money(g.parts[2])+
        ' ＋ 退还手续费 '+money(g.parts[3])+' ＝ 应结 '+money(g.expected):
        g.errors?'本组不计算合计。请先修正数据问题。':'未找到对应渠道明细。';
      const body=$('detailBody');body.replaceChildren();
      for(const r of paginate(g.rows,detailPage,true)){
        const tr=el('tr');
        tr.append(td(source[r.side]+' · '+r.line),td(r.id||'—'),td(kindName(r)),td(money(r.cents)),td(r.issues.join('；')||'—'));
        body.append(tr);
      }
      $('details').hidden=false;$('batchTitle').focus();
    }
    function render(){
      $('details').hidden=true;selected=returnTo=null;
      const filter=$('filter').value,term=$('search').value.trim();
      const shown=result.batches.filter(g=>{
        if(term&&!g.batch.includes(term))return false;
        if(filter==='issues')return g.status!=='equal';
        if(filter==='missing')return g.status==='channel'||g.status==='bank';
        if(filter==='blocked')return g.status==='invalid'||g.status==='pending';
        return !filter||g.status===filter;
      });
      const body=$('batchBody');body.replaceChildren();
      for(const g of paginate(shown,page,false)){
        const tr=el('tr'),batch=el('td'),button=el('button',g.channel+' / '+g.bank+' 笔');
        tr.dataset.state=g.status;
        batch.append(el('span',title(g)),el('span',reason(g),'help'));
        button.setAttribute('aria-label','查看 '+title(g)+' 明细：渠道 '+g.channel+' 笔，银行 '+g.bank+' 笔');
        button.onclick=()=>{selected=g;returnTo=button;detailPage=0;detail();};
        const cell=el('td');cell.append(button);
        tr.append(td(labels[g.status]),batch,td(money(g.expected)),td(money(g.actual)),td(money(g.gap)),cell);
        body.append(tr);
      }
    }
    function run(){
      clearOutput();
      try{
        result=compare(docs.channel,docs.bank);
        const counts={};
        for(const g of result.batches)counts[g.status]=(counts[g.status]||0)+1;
        for(const s of Object.keys(labels)){
          if(counts[s])$('counts').append(el('span',labels[s]+' '+counts[s]+' 组'));
        }
        if(result.unknown)$('warning').textContent='有 '+result.unknown+' 行缺少有效批次号，另列为未归属行。所有金额相等的批次暂标为待查归属，修正后请重新核对。';
        $('issuesCsv').disabled=result.batches.every(g=>g.status==='equal');
        render();$('results').hidden=false;$('results').scrollIntoView();
      }catch(e){$('notice').textContent=e.message;}
    }
    $('demo').onclick=()=>{
      reset();demoActive=true;
      for(const side of ['channel','bank']){
        const rows=parse(demo[side],side);
        setSide(side,rows,'合成演示 · '+rows.length+' 条');
      }
      run();
    };
    $('compare').onclick=run;$('clear').onclick=reset;
    $('summaryCsv').onclick=()=>download(exportCsv(result),'summary');
    $('issuesCsv').onclick=()=>download(exportCsv(result,true),'issues');
    $('filter').onchange=$('search').oninput=()=>{page=0;render();};
    $('prev').onclick=()=>{page--;render();};
    $('next').onclick=()=>{page++;render();};
    $('detailPrev').onclick=()=>{detailPage--;detail();};
    $('detailNext').onclick=()=>{detailPage++;detail();};
    $('back').onclick=()=>{$('details').hidden=true;returnTo.focus();};
  }
  return {parse,compare,exportCsv,headers,demo,mount};
});
