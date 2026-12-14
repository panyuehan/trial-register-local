const fs=require('node:fs/promises');
const {editable,inspect,update}=require('./row-update.cjs');
const {validate,hash,duplicateKey}=require('./model.cjs');

function proposal(service,id,values) {
  const record=service.state.records.find(r=>r.id===id && !r.hiddenAt);
  if (!record?.written || service.isPending(id)) throw Error('记录不存在或写入尚待恢复');
  const next={...record};
  const changes=[];
  for(const key of editable) {
    if (!Object.hasOwn(values,key)) continue;
    const after=String(values[key]??'').trim(),before=String(record[key]??'');
    if (after===before) continue;
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(after)) throw Error('字段含 Excel 不支持的字符');
    next[key]=after;changes.push({key,before,after});
  }
  if (!changes.length) throw Error('请先修改至少一个归档字段');
  const errors=validate(next,service.state.settings);
  if (errors.length) throw Error(errors.join('；'));
  if (duplicateKey(next)!==duplicateKey(record) && !record.allowDuplicate &&
      service.state.records.some(other=>other.id!==id && duplicateKey(other)===duplicateKey(next)))
    throw Error('修改后的项目、患者、日期和周期与已有安排重复，请先核对');
  const token=hash(JSON.stringify([id,record.written,changes]));
  return {record,next,changes,token};
}
module.exports={
  async reviewRevision(id,values) {
    const {record,next,changes,token}=proposal(this,id,values);
    let problem='';
    try {
      const target=await this.inRoot(record.written.file);
      await this.checkWriteAccess(target);
      await inspect(await fs.readFile(target),record,next);
    } catch(e) {problem=e.code==='ENOENT'?'找不到原归档文件':e.message;}
    return {changes,token,location:record.written,problem};
  },
  async submitRevision(id,values,token,apply) {
    const p=proposal(this,id,values);
    if(p.token!==token) throw Error('记录已变化，请重新核对更改');
    if(!apply){
      const prior=p.record.revisionDraft;
      p.record.revisionDraft=Object.fromEntries(p.changes.map(c=>[c.key,c.after]));
      try {await this.store.save();} catch(error) {
        if(prior)p.record.revisionDraft=prior;else delete p.record.revisionDraft;
        throw error;
      }
      return;
    }
    const target=await this.inRoot(p.record.written.file);
    const result=await this.writeGroup({file:target,records:[p.record]},before=>update(before,p.record,p.next,p.changes));
    if(!result.ok) throw Error(result.error);
    return result;
  }
};
