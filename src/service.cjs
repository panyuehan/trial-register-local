const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');const {hash,parse,normalizeProject,validDate,dateName,validate,duplicateKey,FIELDS}=require('./model.cjs');const xlsx=require('./xlsx.cjs');const archive=require('./archive.cjs');const imports=require('./imports.cjs');
class Service{
 constructor(store,template){this.store=store;this.template=template;this.pending=new Map();}
 get state(){return this.store.state;}
 snapshot(){return {...this.state,records:this.state.records.filter(r=>!r.hiddenAt),trash:[...this.state.trash,...this.state.records.filter(r=>r.hiddenAt).map(record=>({id:'archive:'+record.id,deletedAt:record.hiddenAt,record}))].sort((a,b)=>b.deletedAt.localeCompare(a.deletedAt)),version:'1.6.0',dataPath:this.store.file};}
 async recover(){for(const op of this.state.operations.filter(o=>o.phase==='pending')){let current=null;try{current=hash(await fs.readFile(op.target));}catch(e){if(e.code!=='ENOENT'){op.recoveryError='无法读取目标文件，请恢复路径或权限后重新启动';continue;}}if(current===op.afterHash){this.finish(op);}else if(current===op.beforeHash){op.phase='cancelled';op.error='上次未完成写入，原文件保持不变，可重试';}else{op.recoveryError='目标文件与写入前后快照均不同，请人工核查。为避免重复，涉及记录已锁定。';continue;}await this.cleanLock(op);await this.store.save();}}
 async cleanLock(op){try{const j=JSON.parse(await fs.readFile(op.target+'.trial-lock','utf8'));if(j.op===op.id)await fs.unlink(op.target+'.trial-lock');}catch{}if(op.temp)await fs.rm(op.temp,{force:true}).catch(()=>{});}
 finish(op){for(const loc of op.locations){const r=this.state.records.find(r=>r.id===loc.id);if(r && op.kind==='update'){
    for(const {key,after} of loc.changes){r[key]=after;(r.provenance||={})[key]='人工填写';}
    delete r.revisionDraft;r.updated=op.time;
    const counts=new Map();
    for(const item of this.state.records){const k=duplicateKey(item);counts.set(k,(counts.get(k)||0)+1);}
    for(const item of this.state.records)item.duplicate=counts.get(duplicateKey(item))>1;
    for(const correction of this.state.corrections||[]){
     if(correction.recordId===r.id && correction.status==='pending'){
      correction.status='superseded';correction.supersededAt=op.time;
     }
    }
   }
   if(r)r.written={file:op.target,sheet:loc.sheet,row:loc.row,time:op.time};const p=this.state.projects.find(p=>normalizeProject(p.project)===normalizeProject(loc.project));if(p&&!p.binding)p.binding={file:op.target,sheet:loc.sheet};}op.phase='done';if(!this.state.logs.some(l=>l.operation===op.id))this.state.logs.unshift({id:crypto.randomUUID(),operation:op.id,time:op.time,file:op.target,count:op.locations.length,locations:op.locations,backup:op.backup,kind:op.kind||'append',status:'success'});}
 async analyze(file,year,defaultDate,options={}){
  if(!Number.isInteger(year)||year<1900||year>2199)throw Error('请填写有效年份');
  const scope=options.scope||'today',now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  if(!['today','date','all'].includes(scope))throw Error('导入日期范围无效');
  const targetDate=scope==='today'?today:scope==='date'?options.targetDate:'';
  if(scope!=='all'&&!validDate(targetDate))throw Error('请选择有效的安排日期');
  if(defaultDate&&!validDate(defaultDate))throw Error('指定安排日期无效');
  if(path.extname(file).toLowerCase()!=='.xlsx')throw Error('请选择.xlsx格式文件');
  const bytes=await fs.readFile(file),data=await xlsx.readSchedule(bytes,year,this.state.settings.parseTemplate),batch=crypto.randomUUID();
  const filtered=[],records=[],skipped=[...data.skipped];
  for(const e of data.entries){
   if(!e.arrangementDate){
    if(options.allowUndated===true&&defaultDate&&e.dateIssue==='未找到上方安排日期表头')e.arrangementDate=defaultDate;
    else{skipped.push({sheet:e.sheet,cell:e.cell,text:e.raw,reason:(e.dateIssue||'安排日期无法确定')+'，未导入'});continue;}
   }
   if(targetDate&&e.arrangementDate!==targetDate){filtered.push({sheet:e.sheet,cell:e.cell,date:e.arrangementDate});continue;}
   const r=parse(e.raw,{sourceFile:path.basename(file),sourceHash:hash(bytes),sheet:e.sheet,cell:e.cell,arrangementDate:e.arrangementDate,batch},this.state.projects,this.state.settings.parseTemplate);
   r.importKey=hash(JSON.stringify([r.sheet,r.cell,r.raw,r.arrangementDate]));r.duplicate=this.state.records.some(old=>duplicateKey(old)===duplicateKey(r));records.push(r);
  }
  const token=crypto.randomUUID(),result={token,file:path.basename(file),year,scope,targetDate,records,skipped,filtered,availableDates:[...new Set(data.entries.map(e=>e.arrangementDate).filter(Boolean))].sort(),alreadyImported:records.filter(r=>this.state.records.some(o=>o.importKey===r.importKey)).length};
  result.rows=imports.matches(records,this.state.records,id=>this.isPending(id));result.revision=imports.revision(this.state);this.pending.set(token,result);return result;
 }
 previewParse(raw,template,date){require('./parse-template.cjs').compile(template);if(typeof raw!=='string'||raw.length>6000)throw Error('示例原文不得超过6000字');return parse(raw,{arrangementDate:validDate(date)?date:''},[],template);}
 async saveRecord(id,values){const r=this.state.records.find(r=>r.id===id);if(!r)throw Error('记录不存在');if(r.written||this.isPending(id))throw Error('已写入或待恢复记录不能修改');for(const k of [...FIELDS,'start'])if(k in values){const v=String(values[k]??'').trim();if(v!==r[k]){r[k]=v;r.provenance[k]='人工填写';}}r.allowDuplicate=values.allowDuplicate===true;r.confirmed=false;r.updated=new Date().toISOString();await this.store.save();return r;}
 isPending(id){return this.state.operations.some(o=>o.phase==='pending'&&o.locations.some(l=>l.id===id));}
 async confirm(ids,value){for(const r of this.state.records){if(ids.includes(r.id)&&!r.written&&!this.isPending(r.id))r.confirmed=!!value;}await this.store.save();}
 async saveSettings(settings){const s={...this.state.settings};for(const k of ['root','format','required','identity','archiveLayout','parseTemplate'])if(k in settings)s[k]=settings[k];if(!['patient','hospital'].includes(s.identity))s.identity='patient';if(!Array.isArray(s.required))throw Error('必填字段配置无效');s.required=[...new Set(['project','start',s.identity,...s.required.filter(k=>[...FIELDS,'start'].includes(k))])];dateName('2026-01-07',s.format);if(!archive.LAYOUTS.includes(s.archiveLayout))throw Error('不支持的归档方式');if(s.root){const st=await fs.stat(s.root);if(!st.isDirectory())throw Error('请选择有效的总文件夹');}require('./parse-template.cjs').compile(s.parseTemplate);this.pending.clear();this.state.settings=s;this.state.archiveSetupPending=false;await this.store.save();}
 async saveProject(values){const project=String(values.project||'').trim();if(!project)throw Error('请填写项目名称');if(values.start&&!validDate(values.start))throw Error('项目启动日期必须是完整日期');const previous=this.state.projects.find(p=>normalizeProject(p.project)===normalizeProject(project));const p={...(previous||{id:crypto.randomUUID()}),project};for(const k of ['start','pi','crc','drug'])p[k]=String(values[k]||'').trim();p.aliases=String(values.aliases||'').split(/[,，\n]/).map(s=>s.trim()).filter(Boolean);if(this.state.projects.some(x=>x.id!==p.id&&[normalizeProject(x.project),...(x.aliases||[]).map(normalizeProject)].some(n=>[normalizeProject(project),...p.aliases.map(normalizeProject)].includes(n))))throw Error('项目名称或别名与已有项目重复');if(previous)this.state.projects=this.state.projects.map(x=>x.id===p.id?p:x);else this.state.projects.push(p);await this.store.save();return p;}
 async bindProject(id,file,sheet){const p=this.state.projects.find(p=>p.id===id);if(!p)throw Error('项目不存在');const resolved=await this.inRoot(file);const infos=await xlsx.inspectFile(resolved);const sh=infos.find(s=>s.name===sheet);if(!sh?.valid)throw Error('目标表头不符合登记模板');if(sh.projects.some(n=>normalizeProject(n)!==normalizeProject(p.project)))throw Error('目标表包含不同项目');p.binding={file:resolved,sheet};await this.store.save();}
 async inRoot(file){const real=await archive.confined(this.state.settings.root,file);if(path.extname(real).toLowerCase()!=='.xlsx')throw Error('目标必须是.xlsx文件');return real;}
 async target(r,index){const root=this.state.settings.root;if(!root)throw Error('请先在设置中选择Excel保存文件夹');const p=this.state.projects.find(p=>normalizeProject(p.project)===normalizeProject(r.project));if(p?.binding){if((p.start&&p.start!==r.start)||(p.binding.start&&p.binding.start!==r.start))throw Error('记录启动日期与已关联项目资料不一致，请核实后再写入');const file=await this.inRoot(p.binding.file);await fs.access(file);return{file,sheet:p.binding.sheet};}
 const matches=archive.candidates(await index(),r.start);
 if(matches.length>1){const error=Error('同一启动日期存在多个归档文件，请选择本项目使用的文件');error.candidates=matches;throw error;}
 if(matches.length){const file=await this.inRoot(matches[0]);const sheets=await xlsx.inspectFile(file);if(!sheets.some(s=>s.valid))throw Error('已有同日期文件的表头不符合登记模板，请核实：'+file);return{file,sheet:null};}
 return{file:await this.inRoot(path.join(root,...archive.archiveParts(r.start,this.state.settings))),sheet:null};}
 async selectArchive(id,file){const r=this.state.records.find(r=>r.id===id);if(!r||r.written||this.isPending(id))throw Error('记录不存在或已锁定');const resolved=await this.inRoot(file);const matches=archive.candidates(await archive.scan(this.state.settings.root),r.start);if(!matches.includes(resolved))throw Error('候选文件已变化，请重新检查写入位置');const sheets=await xlsx.inspectFile(resolved);if(!sheets.some(s=>s.valid))throw Error('目标表头不符合登记模板');const matching=sheets.filter(s=>s.valid&&s.projects.some(n=>normalizeProject(n)===normalizeProject(r.project)));if(matching.length>1||matching.some(s=>s.projects.some(n=>normalizeProject(n)!==normalizeProject(r.project))))throw Error('该文件中的项目工作表有冲突，请在项目资料中核查');let p=this.state.projects.find(p=>normalizeProject(p.project)===normalizeProject(r.project));if(p&&p.start&&p.start!==r.start)throw Error('记录启动日期与项目资料不一致');if(!p){p={id:crypto.randomUUID(),project:r.project,start:r.start,aliases:[]};this.state.projects.push(p);}p.binding={file:resolved,sheet:matching[0]?.name||null,start:r.start};await this.store.save();}
 async plan(ids){const groups=new Map(),blocked=[];let cached;const index=()=>cached||(cached=archive.scan(this.state.settings.root));for(const r of this.state.records.filter(r=>ids.includes(r.id))){let errs=validate(r,this.state.settings);if(!r.confirmed)errs.push('尚未确认');if(r.written)errs.push('已经写入');if(this.isPending(r.id))errs.push('上次写入待恢复');if(!r.allowDuplicate&&this.state.records.some(o=>o.id!==r.id&&duplicateKey(o)===duplicateKey(r)))errs.push('存在疑似重复记录，请核实后在详情中允许本条作为独立记录');if(errs.length){blocked.push({id:r.id,patient:r.patient,errors:errs});continue;}try{const t=await this.target(r,index);if(!groups.has(t.file))groups.set(t.file,{file:t.file,records:[],bindings:{}});const g=groups.get(t.file);g.records.push(r);if(t.sheet)g.bindings[normalizeProject(r.project)]=t.sheet;}catch(e){blocked.push({id:r.id,patient:r.patient,errors:[e.message],candidates:e.candidates||[]});}}return{groups:[...groups.values()],blocked};}
 async write(ids){
  const plan=await this.plan(ids),results=[];
  for(const group of plan.groups){
   const result=await this.writeGroup(group,async before=>xlsx.append(before,group.records,await fs.readFile(this.template),group.bindings));
   results.push(result);
  }
  return {results,blocked:plan.blocked};
 }
 async checkWriteAccess(target){
  for(const marker of ['~$'+path.basename(target),'.~lock.'+path.basename(target)+'#']){
   try{await fs.access(path.join(path.dirname(target),marker));}catch(e){if(e.code==='ENOENT')continue;throw e;}
   throw Error('目标文件可能正在被 WPS/Excel 使用，请关闭后重试');
  }
 }
 async writeGroup(group,generate){const id=crypto.randomUUID(),target=group.file;let op,locked=false;try{await this.inRoot(target);await fs.mkdir(path.dirname(target),{recursive:true});await this.inRoot(target);await this.checkWriteAccess(target);const lock=await fs.open(target+'.trial-lock','wx',0o600);await lock.writeFile(JSON.stringify({op:id,pid:process.pid,time:new Date().toISOString()}));await lock.close();locked=true;let before=null;try{before=await fs.readFile(target);}catch(e){if(e.code!=='ENOENT')throw e;}const generated=await generate(before);const time=new Date().toISOString(),backup=before?path.join(this.state.settings.root,'备份',time.replace(/[:.]/g,'-')+'-'+id.slice(0,8)+'-'+path.basename(target)):null;if(backup){await archive.confined(this.state.settings.root,backup);await fs.mkdir(path.dirname(backup),{recursive:true});await archive.confined(this.state.settings.root,backup);const h=await fs.open(backup,'wx',0o600);try{await h.writeFile(before);await h.sync();}finally{await h.close();}}op={id,target,backup,time,temp:target+'.'+id+'.tmp',phase:'pending',...generated};delete op.buffer;this.state.operations.push(op);await this.store.save();const h=await fs.open(op.temp,'wx',0o600);try{await h.writeFile(generated.buffer);await h.sync();}finally{await h.close();}let now=null;try{now=hash(await fs.readFile(target));}catch(e){if(e.code!=='ENOENT')throw e;}if(now!==op.beforeHash)throw Error('文件在写入期间被其他程序修改，已停止保存');await this.checkWriteAccess(target);await fs.rename(op.temp,target);this.finish(op);await this.store.save();return {file:target,count:group.records.length,ok:true};}catch(e){if(op?.phase==='pending'){const current=await fs.readFile(target).then(hash,()=>null);if(current===op.afterHash){this.finish(op);await this.store.save();return {file:target,count:group.records.length,ok:true};}if(current===op.beforeHash){op.phase='failed';op.error=e.message;}else op.recoveryError='写入时发生外部更改，需核对文件后处理';}this.state.logs.unshift({id,time:new Date().toISOString(),file:target,count:group.records.length,status:'failed',error:e.code==='EEXIST'?'另一个写入任务或残留锁占用文件，请检查后重试':e.message});await this.store.save();return {file:target,ok:false,error:e.code==='EEXIST'?'归档文件正由其他任务使用，请稍后重试':e.message};}finally{if(locked&&(!op||op.phase!=='pending')){if(op)await this.cleanLock(op);else await fs.rm(target+'.trial-lock',{force:true}).catch(()=>{});}}}
}
Object.assign(Service.prototype,require('./import-service.cjs'),require('./revisions.cjs'));
module.exports={Service};
