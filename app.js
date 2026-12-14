'use strict';
const L=globalThis.LedgerCheck;
const $=(q)=>document.getElementById(q);
const panes=['left','right'].map(id=>({id,el:$(id),doc:null,fields:{},token:0}));
const chunk=50;
let rows=[],current=0;
const demoData=[
'交易日期,金额,流水号,摘要\n2026-10-01,1200.00,B-101,收到 October 展会款\n2026-10-02,-680.00,B-102,设备维修\n2026-10-03,306.50,,样品结算\n2026-10-04,40.00,,同额 A\n2026-10-04,40.00,,同额 B\n2026-10-05,89.00,B-105,只在流水出现\n2026-10-06,10.00,B-106,重复编号甲\n2026-10-06,10.00,B-106,重复编号乙\n2026-02-30,5.00,B-108,无效日期',
'日期,金额,凭证号,备注\n2026-10-01,1200,B-101,展会款\n2026-10-02,-665,B-102,账簿少计 15\n2026-10-04,306.5,,样品结算晚一天\n2026-10-04,40.00,,未注明用途\n2026-10-07,-12.00,B-107,只在账簿出现\n2026-10-06,10.00,B-106,编号待查'
];
const fieldNames={date:'日期列',amount:'金额列',id:'编号列（选填）',memo:'备注列（选填）'};
function notify(t){$('notice').textContent=t;}
function option(value,label){const o=document.createElement('option');o.value=value;o.textContent=label;return o;}
function clearOutput(){rows=[];$('results').hidden=true;$('detail').replaceChildren();$('summary').replaceChildren();}
function setPane(p,doc,note=''){
  p.doc=doc;p.fields={};
  const m=p.el.querySelector('.mapping');m.replaceChildren();m.hidden=!doc;
  p.el.querySelector('.file-note').textContent=note;
  if(doc){
    const selected=L.autoMap(doc.headers);
    Object.entries(fieldNames).forEach(([k,v])=>{
      const label=document.createElement('label'),select=document.createElement('select');
      label.textContent=v;select.add(option(-1,'不选择'));
      doc.headers.forEach((h,i)=>select.add(option(i,(i+1)+' · '+(h||'（无列名）'))));
      select.value=selected[k];label.append(select);m.append(label);p.fields[k]=select;
      select.addEventListener('change',clearOutput);
    });
  }
  $('run').disabled=!panes.every(q=>q.doc);
}
for(const p of panes){
  p.el.querySelector('input').addEventListener('change',async(e)=>{
    const f=e.currentTarget.files[0],token=++p.token;
    clearOutput();setPane(p,null);notify('');
    if(!f)return;
    try{
      if(f.size>10*1024*1024) throw Error('每份文件上限 10 MiB');
      const b=await f.arrayBuffer();if(token!==p.token)return;
      let text,enc='UTF-8';
      try{
        text=new TextDecoder('utf-8',{fatal:true}).decode(b);
      }catch{
        text=new TextDecoder('gb18030',{fatal:true}).decode(b);enc='GB18030';
      }
      if(text.includes('\0'))throw Error('请导出 UTF-8 或 GB18030 编码的 CSV');
      const doc=L.parse(text);
      setPane(p,doc,f.name+' · '+doc.rows.length+' 条 · '+enc);
    }catch(err){if(token===p.token)notify(err.message);}
  });
}
function reset(){
  clearOutput();
  for(const p of panes){p.token++;p.el.querySelector('input').value='';setPane(p,null);}
  $('days').value=2;$('invert').checked=false;$('filter').value='';$('query').value='';notify('');
}
$('clear').addEventListener('click',reset);$('days').addEventListener('input',clearOutput);$('invert').addEventListener('change',clearOutput);
$('demo').addEventListener('click',()=>{reset();panes.forEach((p,i)=>setPane(p,L.parse(demoData[i]),'合成演示 · '+(i?'公司账簿':'银行流水')));run();});
function run(){
  clearOutput();notify('');
  try{
    const data=panes.map((p,i)=>L.normalize(p.doc,Object.fromEntries(Object.entries(p.fields).map(([k,v])=>[k,Number(v.value)])),{invert:i===1&&$('invert').checked}));
    const days=$('days').valueAsNumber;
    rows=L.match(...data,days);
    const summary=$('summary');const count={};
    rows.forEach(r=>{count[r.status]=(count[r.status]||0)+1;});
    const filter=$('filter');filter.replaceChildren(option('','全部'));
    for(const [k,label] of Object.entries(L.labels)){
      if(!count[k])continue;
      const tag=document.createElement('span');tag.textContent=label+' '+count[k];summary.append(tag);filter.add(option(k,label));
    }
    $('query').value='';current=0;$('results').hidden=false;render();
    notify('已读取左表 '+panes[0].doc.rows.length+' 条、右表 '+panes[1].doc.rows.length+' 条。合并后的结果项 '+rows.length+'。');
  }catch(err){notify(err.message);}
}
$('run').addEventListener('click',run);
const cell=(v)=>{const td=document.createElement('td');td.textContent=v;return td;};
function side(q){
  if(!q)return cell('—');
  const td=cell('');
  for(const value of ['行 '+q.line+' · '+q.iso+' · '+(q.error?q.rawAmount:L.money(q.cents)),[q.id,q.memo].filter(Boolean).join(' · ')]){
    const span=document.createElement('span');span.className='line';span.textContent=value;td.append(span);
  }
  return td;
}
function render(){
  const s=$('filter').value,t=$('query').value.trim().toLowerCase();
  const items=rows.filter(r=>(!s||r.status===s)&&(!t||[r.left?.id,r.left?.memo,r.right?.id,r.right?.memo].some(v=>(v||'').toLowerCase().includes(t))));
  const pages=Math.max(1,Math.ceil(items.length/chunk));current=Math.min(current,pages-1);
  const body=$('detail');body.replaceChildren();
  items.slice(current*chunk,(current+1)*chunk).forEach(r=>{const tr=document.createElement('tr');tr.append(cell(L.labels[r.status]),side(r.left),side(r.right),cell(r.reason));body.append(tr);});
  $('page').textContent=(current+1)+' / '+pages+' 页 · '+items.length+' 项';$('prev').disabled=current===0;$('next').disabled=current>=pages-1;
}
$('prev').addEventListener('click',()=>{current--;render();});$('next').addEventListener('click',()=>{current++;render();});
$('filter').addEventListener('change',()=>{current=0;render();});$('query').addEventListener('input',()=>{current=0;render();});
$('download').addEventListener('click',()=>{
  const url=URL.createObjectURL(new Blob([L.exportCsv(rows)],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='ledgercheck-report.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
