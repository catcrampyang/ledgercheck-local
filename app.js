'use strict';
const L=globalThis.LedgerCheck;
const $=(q)=>document.getElementById(q);
const panes=['left','right'].map(id=>({id,el:$(id),doc:null,fields:{},token:0}));
const R=globalThis.LedgerReview;
const chunk=50,reviewChunk=8;
let suggestions=[],proposals=[],decisions=Object.create(null),reviewPage=0;
let fingerprint='',generation=0,importToken=0,dirty=false;
const drafts=new Map();
const suggestionId=r=>'pair-'+r.left.line+'-'+r.right.line;
const reviewNotice=t=>{$('reviewNotice').textContent=t;};
const canDiscard=()=>!dirty||confirm('当前复核进度尚未导出为 JSON，继续将丢失修改。确定继续？');
let rows=[],current=0,filteredRows=[],runData=null;
const profilePanel=LedgerProfiles.mount({
  host:$('profiles'),getPanes:()=>panes,
  getSettings:()=>({window:$('days').valueAsNumber,reverse:$('invert').checked,split:$('split').checked}),
  applySettings:({window,reverse,split})=>{
    $('days').value=$('days').dataset.previous=String(window);
    $('invert').checked=reverse;$('invert').dataset.previous=String(reverse);
    $('split').checked=split;$('split').dataset.previous=String(split);
  },
  beforeApply:canDiscard,onApplied:()=>clearOutput(),download,notify
});
const controlPanel=LedgerControls.mount({host:$('controlHost'),download,notify});
const closeoutPanel=LedgerCloseout.mount({host:$('closeoutHost'),download,notify});
function refreshCloseout(){
  if(runData) closeoutPanel.refresh({...runData,items:suggestions,decisions});
}
const demoData=[
'交易日期,金额,流水号,摘要\n2026-10-01,1200.00,B-101,收到 October 展会款\n2026-10-02,-680.00,B-102,设备维修\n2026-10-03,306.50,,样品结算\n2026-10-04,40.00,,同额 A\n2026-10-04,40.00,,同额 B\n2026-10-05,89.00,B-105,只在流水出现\n2026-10-06,10.00,B-106,重复编号甲\n2026-10-06,10.00,B-106,重复编号乙\n2026-02-30,5.00,B-108,无效日期\n2026-11-01,960.00,,十月渠道结算',
'日期,金额,凭证号,备注\n2026-10-01,1200,B-101,展会款\n2026-10-02,-665,B-102,账簿少计 15\n2026-10-04,306.5,,样品结算晚一天\n2026-10-04,40.00,,未注明用途\n2026-10-07,-12.00,B-107,只在账簿出现\n2026-10-06,10.00,B-106,编号待查\n2026-11-01,360.00,,渠道甲\n2026-11-02,600.00,,渠道乙'
];
const monthEndData=[
  '交易日期,金额,流水号,摘要\n2026-10-30,50,T-01,停车费\n2026-11-01,1200,P-10,物业费到账\n2026-11-01,960,,渠道结算\n2026-10-32,20,X-1,日期待查',
  '日期,金额,凭证号,备注\n2026-10-30,50,T-01,停车费\n2026-10-31,1200,P-10,物业费收款\n2026-10-31,360,,渠道甲\n2026-10-31,600,,渠道乙'
];
const fieldNames={date:'日期列',amount:'金额列',id:'编号列（选填）',memo:'备注列（选填）'};
function notify(t){$('notice').textContent=t;}
function option(value,label){const o=document.createElement('option');o.value=value;o.textContent=label;return o;}
function clearOutput(){
  generation++;importToken++;
  suggestions=[];proposals=[];decisions=Object.create(null);drafts.clear();
  dirty=false;fingerprint='';reviewPage=0;
  $('reviewFilter').value='';$('reviewList').replaceChildren();
  $('saveReview').disabled=$('loadReview').disabled=true;
  reviewNotice('');notify('');
  rows=[];filteredRows=[];runData=null;controlPanel.refresh(null);closeoutPanel.refresh(null);
  $('scopeSummary').textContent='';$('downloadExcluded').hidden=true;
  $('downloadFiltered').disabled=true;$('filterError').textContent='';
  $('results').hidden=true;$('detail').replaceChildren();$('summary').replaceChildren();}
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
      watch(select);
    });
  }
  $('run').disabled=!panes.every(q=>q.doc);
  profilePanel.refresh();
}
for(const p of panes){
  p.el.querySelector('input').addEventListener('change',async(e)=>{
    const f=e.currentTarget.files[0];
    if(!f)return;
    e.currentTarget.value='';
    if(!canDiscard())return;
    const token=++p.token;
    clearOutput();setPane(p,null);notify('');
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
// Changing a source, mapping or option invalidates the whole review session.
function watch(control){
  const key=control.type==='checkbox'?'checked':'value';
  const snapshot=()=>{control.dataset.previous=String(control[key]);};
  snapshot();
  control.addEventListener(['number','date'].includes(control.type)?'input':'change',()=>{
    if(!canDiscard()){
      control[key]=key==='checked'?control.dataset.previous==='true':control.dataset.previous;
      return;
    }
    if(control.id==='cutoffMode')$('cutoffDate').disabled=!control.checked;
    snapshot();clearOutput();profilePanel.refresh();
  });
}
function reset(){
  clearOutput();
  for(const p of panes){p.token++;p.el.querySelector('input').value='';setPane(p,null);}
  $('cutoffMode').checked=false;$('cutoffMode').dataset.previous='false';
  $('cutoffDate').disabled=true;$('cutoffDate').value=$('cutoffDate').dataset.previous='';
  $('days').value=$('days').dataset.previous='2';
  $('invert').checked=false;$('invert').dataset.previous='false';
  $('split').checked=true;$('split').dataset.previous='true';
  $('filter').value='';$('query').value='';notify('');
}
$('clear').addEventListener('click',()=>{if(canDiscard())reset();});
['days','invert','split','cutoffMode','cutoffDate'].forEach(id=>watch($(id)));
function demo(files,cutoff=''){
  if(!canDiscard())return;
  reset();
  if(cutoff){
    $('cutoffMode').checked=true;$('cutoffMode').dataset.previous='true';
    $('cutoffDate').disabled=false;$('cutoffDate').value=$('cutoffDate').dataset.previous=cutoff;
  }
  panes.forEach((p,i)=>setPane(p,L.parse(files[i]),'合成演示 · '+(i?'公司账簿':'银行流水')));
  run();
}
$('demo').addEventListener('click',()=>demo(demoData));
$('cutoffDemo').addEventListener('click',()=>demo(monthEndData,'2026-10-31'));

function showScope(data,cutoff){
  const summary=$('scopeSummary');
  if(!cutoff){
    summary.textContent='全批次对账 · 账龄基准日和结果筛选均不改变匹配范围。';
    return;
  }
  const describe=(side,q)=>side+'纳入有效 '+q.valid.length+' 行，剔除期后 '+q.excluded.length+
    ' 行，无效待查 '+q.invalid.length+' 行（其中无法归期 '+q.unknown+' 行）';
  const warning=data.some(q=>!q.valid.length)?' 有表未纳入有效记录，请核对数据覆盖范围。':'';
  summary.textContent='截至 '+cutoff+'（含）重算 · '+describe('左表',data[0])+'；'+describe('右表',data[1])+
    '。请核对完整期间及期初未清项。'+warning;
  $('downloadExcluded').hidden=!data.some(q=>q.excluded.length);
}
$('downloadExcluded').addEventListener('click',()=>{
  if(runData?.params.cutoff)download(LedgerCutoff.exportExcluded(runData),'ledgercheck-excluded.csv');
});
function run(){
  if(!$('results').hidden){$('results').scrollIntoView();return;}
  clearOutput();
  try{
    const maps=panes.map(p=>Object.fromEntries(Object.entries(p.fields).map(([k,v])=>[k,Number(v.value)])));
    const days=$('days').valueAsNumber,invert=$('invert').checked,split=$('split').checked;
    const cutoff=$('cutoffMode').checked?$('cutoffDate').value:'';
    if($('cutoffMode').checked&&(!cutoff||!$('cutoffDate').validity.valid)){
      $('cutoffDate').focus();
      throw Error('请填写有效的对账截止日，范围 1900-01-01 至 9999-12-31。');
    }
    const data=panes.map((p,i)=>LedgerCutoff.scope(
      L.normalize(p.doc,maps[i],{invert:i===1&&invert}),p.doc,cutoff));
    rows=L.match(...data,days);
    const groups=split?LedgerSplits.find(rows,days):{proposals:[]};
    proposals=groups.proposals;
    const pairs=rows.filter(r=>r.status==='suggested').map(r=>({
      id:suggestionId(r),left:[r.left],right:[r.right],reason:r.reason
    }));
    suggestions=proposals.concat(pairs);
    $('splitInfo').textContent='一对一建议 '+pairs.length+' 项 · '+(!split?'未启用拆分与合并':
      groups.limited?'组合搜索量过大，未展示任何组合。请缩小日期窗口或分批导入。':
      '拆分与合并 '+proposals.length+' 组'+(groups.ambiguous?'（另有 '+groups.ambiguous+' 个组合共享来源行，已排除）':''));
    runData={left:data[0],right:data[1],rows,params:{days,invert,split,cutoff}};
    showScope(data,cutoff);
    controlPanel.refresh(runData);
    refreshCloseout();
    renderReviews();
    enableCheckpoint({left:panes[0].doc,right:panes[1].doc,leftMap:maps[0],rightMap:maps[1],days,invert,split,cutoff});
    const summary=$('summary');const count={};
    rows.forEach(r=>{count[r.status]=(count[r.status]||0)+1;});
    const filter=$('filter');filter.replaceChildren(option('','全部'));
    for(const [k,label] of Object.entries(L.labels)){
      if(!count[k])continue;
      const tag=document.createElement('span');tag.textContent=label+' '+count[k];summary.append(tag);filter.add(option(k,label));
    }
    $('query').value=$('resultFrom').value=$('resultTo').value='';current=0;$('results').hidden=false;render();
    notify('已读取左表 '+panes[0].doc.rows.length+' 条、右表 '+panes[1].doc.rows.length+' 条。原始结果 '+rows.length+' 项。');
    $('results').scrollIntoView();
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
  const [from,to]=[$('resultFrom'),$('resultTo')];
  const {rows:items,error}=from.validity.valid&&to.validity.valid
    ?LedgerResultFilter.filter(rows,{status:$('filter').value,query:$('query').value,from:from.value,to:to.value})
    :{rows:[],error:'请输入有效的日期范围。'};
  filteredRows=items;
  $('filterError').textContent=error;
  $('downloadFiltered').disabled=items.length===0;
  const pages=Math.max(1,Math.ceil(items.length/chunk));current=Math.min(current,pages-1);
  const body=$('detail');body.replaceChildren();
  items.slice(current*chunk,(current+1)*chunk).forEach(r=>{const tr=document.createElement('tr');tr.append(cell(L.labels[r.status]),side(r.left),side(r.right),cell(r.reason));body.append(tr);});
  $('page').textContent=(current+1)+' / '+pages+' 页 · '+items.length+' 项';$('prev').disabled=current===0;$('next').disabled=current>=pages-1;
}
$('prev').addEventListener('click',()=>{current--;render();});$('next').addEventListener('click',()=>{current++;render();});
$('filter').addEventListener('change',()=>{current=0;render();});$('query').addEventListener('input',()=>{current=0;render();});

async function enableCheckpoint(params){
  const version=generation;
  try{
    const hash=await R.fingerprint(params);
    if(version!==generation)return;
    fingerprint=hash;
    $('saveReview').disabled=$('loadReview').disabled=false;
  }catch(e){
    if(version===generation)reviewNotice(e.message+'。仍可复核并导出 CSV。');
  }
}
function node(tag,text,cls){
  const el=document.createElement(tag);
  el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
function ledgerSide(entries,label){
  const el=node('div','','entries');
  el.append(node('strong',label+' · '+entries.length+' 笔'));
  for(const r of entries){
    const line=node('div','','entry');
    line.append(node('span','行 '+r.line+' · '+r.iso),node('b',L.money(r.cents)));
    const desc=[r.id,r.memo].filter(Boolean).join(' · ');
    if(desc)line.append(node('span',desc,'desc'));
    el.append(line);
  }
  return el;
}
const wording={pending:'未处理',accepted:'已采纳',rejected:'已排除'};
function counts(){
  let accepted=0,rejected=0;
  for(const d of Object.values(decisions)){
    if(d.status==='accepted')accepted++;
    else rejected++;
  }
  $('reviewCount').textContent='未处理 '+(suggestions.length-accepted-rejected)+' · 已采纳 '+accepted+' · 已排除 '+rejected;
}
function markDirty(){
  importToken++;dirty=true;
  if(fingerprint)reviewNotice(drafts.size?'未处理的备注还未保存。请先采纳、排除或重置对应建议。':'进度已修改，请在离开前保存 JSON。');
}
function renderCard(item){
  const {id,left,right,reason}=item;
  const card=node('article','','card');
  card.dataset.id=id;
  const title=node('div','','bar');
  const badge=node('span','','badge');
  const total=L.money(left.reduce((sum,r)=>sum+r.cents,0n));
  title.append(node('h3',left.length+' 对 '+right.length+'　两侧各 '+total),badge);
  const columns=node('div','','columns');
  columns.append(ledgerSide(left,'左表'),ledgerSide(right,'右表'));
  const note=node('textarea','');
  note.rows=1;note.maxLength=R.maxNoteLength;
  note.placeholder='复核备注（选填，最多 '+R.maxNoteLength+' 字）';
  note.setAttribute('aria-label','复核备注 '+id);
  note.value=decisions[id]?.note??drafts.get(id)??'';
  const actions=node('div','','bar actions');actions.append(note);
  function paint(){
    const status=decisions[id]?.status||'pending';
    card.dataset.state=status;badge.textContent=wording[status];
    for(const b of actions.querySelectorAll('button')){
      if(b.dataset.status!=='reset')b.setAttribute('aria-pressed',String(b.dataset.status===status));
      else b.disabled=status==='pending'&&!note.value;
    }
  }
  note.addEventListener('input',()=>{
    if(decisions[id])decisions[id].note=note.value;
    else if(note.value)drafts.set(id,note.value);
    else drafts.delete(id);
    markDirty();paint();
  });
  for(const [status,label] of [['accepted','采纳'],['rejected','排除'],['reset','重置']]){
    const button=node('button',label);
    button.dataset.status=status;
    button.addEventListener('click',()=>{
      drafts.delete(id);
      if(status==='reset'){delete decisions[id];note.value='';}
      else decisions[id]={status,note:note.value};
      markDirty();refreshCloseout();
      if($('reviewFilter').value)renderReviews();
      else {paint();counts();}
    });
    actions.append(button);
  }
  card.append(title,columns,node('p',reason,'help'),actions);paint();
  return card;
}
function renderReviews(){
  counts();
  const status=$('reviewFilter').value;
  const list=status?suggestions.filter(x=>(decisions[x.id]?.status||'pending')===status):suggestions;
  const pages=Math.max(1,Math.ceil(list.length/reviewChunk));
  reviewPage=Math.min(reviewPage,pages-1);
  const start=reviewPage*reviewChunk;
  $('reviewList').replaceChildren(...list.slice(start,start+reviewChunk).map(renderCard));
  if(!list.length)$('reviewList').append(node('p',suggestions.length?'此状态下没有建议。':'没有可复核建议。请继续核对下方原始差异。','help'));
  $('reviewPager').hidden=pages<2;
  $('reviewPrev').disabled=reviewPage===0;$('reviewNext').disabled=reviewPage===pages-1;
  $('reviewPage').textContent=(reviewPage+1)+' / '+pages+' 页 · '+list.length+' 项';
}
$('reviewFilter').addEventListener('change',()=>{reviewPage=0;renderReviews();});
$('reviewPrev').addEventListener('click',()=>{reviewPage--;renderReviews();$('reviewTitle').scrollIntoView();});
$('reviewNext').addEventListener('click',()=>{reviewPage++;renderReviews();$('reviewTitle').scrollIntoView();});

function download(text,name,mime='text/csv'){
  const cutoff=runData?.params.cutoff;
  if(cutoff&&name!=='ledgercheck-profile.json'){
    name=name.startsWith('ledgercheck-handover-')?'ledgercheck-handover-cutoff-'+cutoff+'.csv':
      name.replace(/\.(csv|json)$/, '-cutoff-'+cutoff+'.$1');
  }
  const url=URL.createObjectURL(new Blob([text],{type:mime+';charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('download').addEventListener('click',()=>download(L.exportCsv(rows),'ledgercheck-report.csv'));
$('downloadFiltered').addEventListener('click',()=>{if(filteredRows.length)download(L.exportCsv(filteredRows),'ledgercheck-filtered.csv');});
for(const id of ['resultFrom','resultTo']) $(id).addEventListener('input',()=>{current=0;render();});
function noDrafts(){
  if(!drafts.size)return true;
  const index=suggestions.findIndex(item=>drafts.has(item.id));
  $('reviewFilter').value='';reviewPage=Math.floor(index/reviewChunk);renderReviews();
  $('reviewList').children[index%reviewChunk].querySelector('textarea').focus();
  reviewNotice('还有 '+drafts.size+' 条未处理备注。先采纳、排除或重置，再导出。');
  return false;
}
$('downloadReview').addEventListener('click',()=>{
  if(!noDrafts())return;
  try{download(LedgerReport.exportCsv(rows,proposals,decisions,suggestionId),'ledgercheck-review.csv');}
  catch(e){reviewNotice(e.message);}
});
$('saveReview').addEventListener('click',()=>{
  if(!noDrafts())return;
  try{
    download(R.serialize(fingerprint,decisions),'ledgercheck-review.json','application/json');
    dirty=false;reviewNotice('已请求下载复核进度，请确认 JSON 文件已保存。');
  }catch(e){reviewNotice(e.message);}
});
$('loadReview').addEventListener('change',async e=>{
  const file=e.currentTarget.files[0];
  e.currentTarget.value='';
  if(!file||!fingerprint)return;
  const token=++importToken;
  try{
    if(file.size>R.maxBytes)throw Error('复核文件上限 16 MiB');
    const bytes=await file.arrayBuffer();
    if(token!==importToken)return;
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const restored=R.restore(text,fingerprint,suggestions.map(item=>item.id));
    if((dirty||Object.keys(decisions).length)&&!confirm('这将替换当前复核进度及备注，确定继续？'))return;
    decisions=restored;drafts.clear();dirty=false;refreshCloseout();
    $('reviewFilter').value='';reviewPage=0;renderReviews();
    reviewNotice('已恢复 '+Object.keys(decisions).length+' 条复核记录。请核对来源与内容。');
  }catch(err){if(token===importToken)reviewNotice('未恢复：'+err.message);}
});
window.addEventListener('beforeunload',e=>{
  if(dirty){e.preventDefault();e.returnValue=true;}
});
