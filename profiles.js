(function(root,factory){
  'use strict';
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.LedgerProfiles=factory();
})(globalThis,function(){
  'use strict';
  const format='ledgercheck-profile', version=1, maxBytes=512*1024;
  const labels={date:'日期',amount:'金额',id:'编号',memo:'备注'};
  const keys=Object.keys(labels), sides=['左表','右表'];
  const exact=(obj,fields)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
    Object.keys(obj).length===fields.length && fields.every(k=>Object.hasOwn(obj,k));

  // Conservative collision check only. Never use normalized/approximate names for remapping.
  function checkHeaders(headers,side){
    if(!Array.isArray(headers)||headers.length<2||headers.length>256)throw Error(side+'须有 2–256 列');
    const seen=new Map();
    headers.forEach((name,i)=>{
      if(typeof name!=='string'||!name.trim()||name.length>256||
         /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)){
        throw Error(side+'第 '+(i+1)+' 列名称为空、过长或含特殊控制字符，请修改表头。');
      }
      const key=name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
      if(seen.has(key))throw Error(side+'第 '+seen.get(key)+'、'+(i+1)+' 列「'+name+'」同名或过于相似，请先区分列名。');
      seen.set(key,i+1);
    });
  }
  function validate(file){
    if(!exact(file,['format','version','sources','settings'])||file.format!==format||
       file.version!==version||!Array.isArray(file.sources)||file.sources.length!==2)throw Error('请选择账合的列模板 JSON，不是复核进度。');
    const s=file.settings;
    if(!exact(s,['window','reverse','split'])||!Number.isInteger(s.window)||s.window<0||s.window>30||
       typeof s.reverse!=='boolean'||typeof s.split!=='boolean')throw Error('模板设置无效，日期窗口须为 0–30 的整数。');
    file.sources.forEach((source,i)=>{
      if(!exact(source,['headers','map'])||!exact(source.map,keys))throw Error(sides[i]+'模板字段不正确。');
      checkHeaders(source.headers,sides[i]);
      const used=new Set();
      for(const k of keys){
        const index=source.map[k];
        if(index===-1&&(k==='memo'||k==='id'))continue;
        if(!Number.isInteger(index)||index<0||index>=source.headers.length)throw Error('请检查'+sides[i]+labels[k]+'列。');
        if(used.has(index))throw Error(sides[i]+'同一列不能分配给多个字段。');
        used.add(index);
      }
    });
  }
  function checkSize(text){
    if(typeof text!=='string'||text.length>maxBytes||new TextEncoder().encode(text).length>maxBytes)throw Error('列模板上限 512 KiB。');
  }
  function serialize(sources,settings){
    // Whitelist only headings, numeric column indexes and options, never rows or file names.
    const {window,reverse,split}=settings;
    const file={format,version,sources:sources.map(({headers,map})=>({
      headers:[...headers],map:Object.fromEntries(keys.map(k=>[k,map[k]]))
    })),settings:{window,reverse,split}};
    validate(file);
    const text=JSON.stringify(file,null,2);
    checkSize(text);
    return text;
  }
  function inspect(text,headers){
    checkSize(text);
    let file;
    try{file=JSON.parse(text);}catch{throw Error('模板不是有效的 JSON。');}
    validate(file);
    // The validated schema has a fixed number of keys. Extra colons outside strings
    // imply duplicate fields (JSON.parse alone would silently keep the last value).
    let quoted=false,count=0;
    for(let i=0;i<text.length;i++){
      if(quoted&&text[i]==='\\')i++;
      else if(text[i]==='"')quoted=!quoted;
      else if(!quoted&&text[i]===':')count++;
    }
    if(count!==4+3+2*(2+keys.length))throw Error('模板包含重复字段。');
    if(!Array.isArray(headers)||headers.length!==2)throw Error('请先导入两份账。');
    const changes=file.sources.map((saved,i)=>{
      const now=headers[i],old=saved.headers;
      checkHeaders(now,sides[i]);
      const map={},missing=[];
      for(const k of keys){
        const name=old[saved.map[k]];
        map[k]=saved.map[k]===-1?-1:now.indexOf(name);
        // Optional but previously mapped columns also affect reconciliation.
        if(saved.map[k]!==-1&&map[k]===-1)missing.push(labels[k]+'列「'+name+'」');
      }
      const added=now.filter(h=>!old.includes(h)), removed=old.filter(h=>!now.includes(h));
      const moved=old.filter((h,j)=>now.includes(h)&&h!==now[j]);
      return {map,missing,added,removed,moved};
    });
    return {changes,settings:file.settings,ok:changes.every(c=>!c.missing.length)};
  }

  function mount(ctx){
    function el(tag,text,id,cls){
      const item=document.createElement(tag);
      if(text)item.textContent=text;
      if(id)item.id=id;
      if(cls)item.className=cls;
      return item;
    }
    const toolbar=el('div','','','bar toolbar');
    const save=el('button','保存模板 JSON','saveProfile');
    const load=el('input','','loadProfile'),label=el('label','检查模板 JSON','','load');
    const apply=el('button','应用模板','applyProfile','primary');
    const preview=el('div','','profilePreview','columns');
    const note=el('p','','profileNotice','help');
    note.setAttribute('role','status');
    save.type=apply.type='button';load.type='file';load.accept='.json,application/json';
    label.append(load);
    toolbar.append(el('strong','每月复用'),save,label,apply);
    ctx.host.append(toolbar,el('p','模板仅含两表列名、列选择和对账设置。请确认首行是表头且不含敏感信息。检查后再应用，不会自动对账。','','help'),preview,note);
    let token=0, pending=null;
    const ready=()=>ctx.getPanes().every(p=>p.doc);
    const headers=()=>ctx.getPanes().map(p=>p.doc.headers);
    const mapOf=p=>Object.fromEntries(keys.map(k=>[k,Number(p.fields[k].value)]));
    function clear(){
      token++;pending=null;apply.hidden=true;preview.replaceChildren();note.textContent='';
    }
    function refresh(){
      clear();load.value='';save.disabled=load.disabled=!ready();
    }
    function show(result){
      const {changes,settings,ok}=result;
      const names=list=>list.map(h=>'「'+h+'」').join('、');
      const current=headers();
      changes.forEach(({map,missing,added,removed,moved},i)=>{
        const box=el('div','','','entries');
        box.append(el('strong',sides[i]+' · '+(missing.length?'映射不完整':added.length||removed.length||moved.length?'表头有变化':'表头一致')));
        if(missing.length)box.append(el('p','找不到：'+missing.join('、')+'。请核对名称或重新选列并另存模板。'));
        if(added.length)box.append(el('p','新增：'+names(added)));
        if(removed.length)box.append(el('p','缺少：'+names(removed)));
        if(moved.length)box.append(el('p','位置变化：'+names(moved)));
        if(!missing.length)box.append(el('p',keys.map(k=>{
          const j=map[k];
          return labels[k]+'：'+(j<0?'不选择':(j+1)+' · '+current[i][j]);
        }).join(' / ')));
        preview.append(box);
      });
      const summary='日期 ±'+settings.window+' 天 · 右表'+(settings.reverse?'取反':'不取反')+' · '+(settings.split?'启用':'关闭')+'拆并账。';
      note.textContent=summary+(ok?' 请核对两表来源、金额方向及列名，确认后点「应用模板」。':' 已阻止应用，当前设置未变。');
      apply.hidden=!ok;
    }
    save.addEventListener('click',()=>{
      clear();
      try{
        const sources=ctx.getPanes().map(p=>({headers:p.doc.headers,map:mapOf(p)}));
        ctx.download(serialize(sources,ctx.getSettings()),'ledgercheck-profile.json','application/json');
        note.textContent='已请求下载列模板，不包含交易明细或复核备注。';
      }catch(e){note.textContent='未保存：'+e.message;}
    });
    load.addEventListener('change',async()=>{
      const f=load.files[0];load.value='';
      if(!f||!ready())return;
      clear();
      const request=token;
      try{
        if(f.size>maxBytes)throw Error('列模板上限 512 KiB。');
        const bytes=await f.arrayBuffer();
        if(request!==token)return;
        const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        const result=inspect(text,headers());
        if(result.ok)pending=text;
        show(result);
      }catch(e){if(request===token)note.textContent='未应用：'+e.message;}
    });
    apply.addEventListener('click',()=>{
      if(!pending||!ready())return;
      const panes=ctx.getPanes();
      const {changes,settings,ok}=inspect(pending,headers());
      if(!ok){refresh();return;}
      const prev=ctx.getSettings();
      const changed=Object.keys(settings).some(k=>settings[k]!==prev[k])||
        panes.some((p,i)=>keys.some(k=>Number(p.fields[k].value)!==changes[i].map[k]));
      if(!changed){clear();note.textContent='已与模板一致，保留现有结果和复核进度。';return;}
      if(!ctx.beforeApply())return;
      panes.forEach((p,i)=>{
        for(const k of keys){
          const control=p.fields[k];
          control.value=control.dataset.previous=String(changes[i].map[k]);
        }
      });
      ctx.applySettings(settings);
      clear();ctx.onApplied();
      note.textContent='已按列名应用模板。核对设置后点「开始对账」。';
    });
    refresh();
    return {refresh};
  }
  return {serialize,inspect,mount,maxBytes};
});
