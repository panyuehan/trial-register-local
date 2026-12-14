const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const I=require('./imports.cjs'),{hash,duplicateKey,validate}=require('./model.cjs');
module.exports={
 async changeRecords(label,change){
  const before=structuredClone(this.state),time=new Date().toISOString();
  const backup=path.join(path.dirname(this.store.file),'操作备份',time.replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8)+'-'+label+'.sqlite');
  await fs.mkdir(path.dirname(backup),{recursive:true});await this.store.backup(backup);
  try{const result=change();const counts=new Map();for(const r of this.state.records){const key=duplicateKey(r);counts.set(key,(counts.get(key)||0)+1);}for(const r of this.state.records)r.duplicate=counts.get(duplicateKey(r))>1;this.state.events||=[];this.state.events.unshift({id:crypto.randomUUID(),time,type:label,backup,result});await this.store.save();return{...result,backup};}
  catch(e){this.store.state=before;throw e;}
 },
 async commitImport(token,options={}){
  const data=this.pending.get(token);if(!data)throw Error('导入预览已失效，请重新选择文件');
  if(data.revision!==I.revision(this.state))throw Error('记录在预览后发生变化，请重新选择并解析安排表');
  const mode=options.mode||'update',archived=options.archived||'keep',decisions=options.decisions||{};
  if(!['update','skip'].includes(mode)||!['keep','manual'].includes(archived))throw Error('导入方式无效');
  const actions=[],used=new Set();
  for(const row of data.rows){
   const choice=decisions[row.id];let targetId=row.targetId,action;
   if(choice==='skip'||row.kind==='locked')action='skip';
   else if(choice==='new'){action='new';targetId=null;}
   else if(choice){if(!row.candidates.some(c=>c.id===choice&&!c.locked))throw Error('选定的对应记录无效');targetId=choice;}
   else if(row.kind==='review'){if(mode==='skip')action='skip';else throw Error('请处理所有“需选择”的记录后再导入');}
   else if(row.kind==='new')action='new';
   let target=targetId?this.state.records.find(r=>r.id===targetId):null;
   if(!action){if(!target)throw Error('对应记录已不存在，请重新解析');action=this.isPending(target.id)?'skip':target.written?'archived':mode==='update'?'update':'skip';}
   if(['update','archived'].includes(action)){if(used.has(target.id))throw Error('多条导入记录选择了同一条旧记录，请保留一条更新，其余选择跳过或独立新增');used.add(target.id);}
   actions.push({action,row,target,independent:choice==='new'&&row.kind!=='new'});
  }
  if(actions.some(a=>a.action==='update')&&options.confirmReplace!==true)throw Error('请确认更新会替换原记录中的手工修改，并恢复为未确认');
  const result=await this.changeRecords('import',()=>{
   const stats={added:0,updated:0,skipped:0,archivedKept:0,corrections:0,existingCorrections:0},recordIds=[];
   const time=new Date().toISOString(),batchId=data.records[0]?.batch||crypto.randomUUID();
   this.state.corrections||=[];
   for(const {action,row,target,independent} of actions){
    if(action==='skip'){stats.skipped++;if(target)recordIds.push(target.id);continue;}
    const incoming=structuredClone(row.record);
    incoming.sourceRecord=I.sourceRecord(incoming);
    if(action==='new'){incoming.allowDuplicate=independent;this.state.records.push(incoming);recordIds.push(incoming.id);stats.added++;continue;}
    recordIds.push(target.id);
    const aliases=[...new Set([...I.sourceKeys(target),incoming.importKey])];
    if(action==='update'){
     const replacement={...incoming,id:target.id,importAliases:aliases,confirmed:false,written:null,allowDuplicate:false,updated:time};
     this.state.records=this.state.records.map(r=>r.id===target.id?replacement:r);stats.updated++;continue;
    }
    // Written records remain immutable snapshots. Linking an additional source
    // prevents a reviewed correction from being imported as an unwritten row.
    target.importAliases=aliases;stats.archivedKept++;
    const diff=I.changes(target,incoming);if(archived!=='manual'||!diff.length)continue;
    const key=hash(JSON.stringify([target.id,diff]));
    if(this.state.corrections.some(c=>c.key===key)){stats.existingCorrections++;continue;}
    for(const c of this.state.corrections)if(c.recordId===target.id&&c.status==='pending'){c.status='superseded';c.supersededAt=time;}
    this.state.corrections.unshift({id:crypto.randomUUID(),key,recordId:target.id,created:time,status:'pending',
      original:structuredClone(target),proposed:incoming,changes:diff});stats.corrections++;
   }
   this.state.batches.unshift({id:batchId,file:data.file,time,count:new Set(recordIds).size,recordIds:[...new Set(recordIds)],summary:stats,skipped:data.skipped});
   return stats;
  });
  this.pending.delete(token);return result;
 },
 async deleteRecords(ids){
  if(!Array.isArray(ids)||!ids.length)throw Error('请先选择要删除的行');
  const set=new Set(ids),records=this.state.records.filter(r=>set.has(r.id));
  if(records.length!==set.size)throw Error('部分记录已变化，请刷新后重试');
  if(records.some(r=>this.isPending(r.id)))throw Error('待恢复写入的记录不能删除');
  if(records.some(r=>r.hiddenAt || (r.written&&!validate(r,this.state.settings).length)))throw Error('完整的已写入记录或已移除的记录不能删除');
  return this.changeRecords('delete',()=>{const time=new Date().toISOString();this.state.trash||=[];
   this.state.trash.unshift(...records.filter(r=>!r.written).map(record=>({id:crypto.randomUUID(),deletedAt:time,record:structuredClone(record)})));
   for(const r of records)if(r.written)r.hiddenAt=time;
   this.state.records=this.state.records.filter(r=>r.written||!set.has(r.id));return{deleted:records.length};});
 },
 async restoreDeleted(ids){
  if(!Array.isArray(ids)||!ids.length)throw Error('请选择需要恢复的记录');
  const chosen=(this.state.trash||[]).filter(x=>ids.includes(x.id));const archived=this.state.records.filter(r=>r.written&&r.hiddenAt&&ids.includes('archive:'+r.id));if(archived.some(r=>this.isPending(r.id)))throw Error('待恢复写入的记录不能操作');if(chosen.length+archived.length!==new Set(ids).size)throw Error('删除记录已变化');
  const matches=I.matches(chosen.map(x=>x.record),this.state.records,id=>this.isPending(id));
  if(matches.some(r=>r.kind!=='new'))throw Error('相同或相似记录已重新导入，不能再次恢复；请核对工作台中的现有记录');
  return this.changeRecords('restore-deleted',()=>{for(const r of archived)delete r.hiddenAt;for(const x of chosen)this.state.records.push({...x.record,confirmed:false});this.state.trash=this.state.trash.filter(x=>!ids.includes(x.id));return{restored:chosen.length+archived.length};});
 },
 async prepareCorrection(id){
  const correction=(this.state.corrections||[]).find(c=>c.id===id&&c.status==='pending');if(!correction)throw Error('更正事项不存在或已处理');
  const record=this.state.records.find(r=>r.id===correction.recordId);if(!record?.written)throw Error('原归档记录不存在');
  const file=record.written.file;if(path.extname(file).toLowerCase()!=='.xlsx')throw Error('归档文件格式无效');
  const real=await fs.realpath(file),bytes=await fs.readFile(real);
  const backup=path.join(path.dirname(this.store.file),'归档更正备份',new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8)+'-'+path.basename(real));
  await fs.mkdir(path.dirname(backup),{recursive:true});const handle=await fs.open(backup,'wx',0o600);
  try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  correction.backups||=[];correction.backups.push({file:backup,time:new Date().toISOString(),hash:hash(bytes)});await this.store.save();return{file:real,backup};
 },
 async completeCorrection(id,confirmed){
  const c=(this.state.corrections||[]).find(c=>c.id===id&&c.status==='pending');if(!c)throw Error('更正事项不存在或已处理');
  if(confirmed!==true)throw Error('请确认已在Excel中完成手动核对处理');
  return this.changeRecords('manual-correction',()=>{c.status='done';c.completed=new Date().toISOString();c.note='用户确认已在Excel中手动处理；软件保留原写入快照，未自动同步Excel内容';return{completed:1};});
 }
};
