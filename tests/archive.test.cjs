const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {Store}=require('../src/store.cjs'),{Service}=require('../src/service.cjs'),M=require('../src/model.cjs'),X=require('../src/xlsx.cjs'),A=require('../src/archive.cjs');
const template=path.join(__dirname,'../assets/template.xlsx');
function rec(extra={}){return{id:crypto.randomUUID(),...Object.fromEntries([...M.FIELDS,'start'].map(k=>[k,''])),project:'DEMO-101',patient:'示例甲',hospital:'000123',date:'2026-10-22',cycle:'C1D1',start:'2023-01-07',blood:'1',confirmed:true,...extra};}
async function fixture(t){const temp=await fs.mkdtemp(path.join(os.tmpdir(),'archive-test-')),root=path.join(temp,'临床试验工作量统计2026年起');await fs.mkdir(root);const store=await new Store().init(path.join(temp,'data','register.sqlite')),service=new Service(store,template);await service.saveSettings({...M.DEFAULTS,root});t.after(async()=>{store.close();await fs.rm(temp,{recursive:true,force:true});});return{temp,root,store,service};}
async function workbook(file,records=[rec()]){await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,(await X.append(null,records,await fs.readFile(template))).buffer);}
test('新安装默认按年月归档；预览不建目录；写入创建目录，备份位于总目录',async t=>{const{root,store,service}=await fixture(t);const a=rec();service.state.records.push(a);const expected=path.join(root,'2023年','1月份','2023-01-07.xlsx');assert.equal(service.state.settings.archiveLayout,'year-month');assert.equal((await service.plan([a.id])).groups[0].file,expected);await assert.rejects(fs.access(path.dirname(expected)));assert.ok((await service.write([a.id])).results[0].ok);const before=await fs.readFile(expected);const b=rec({patient:'示例乙'});service.state.records.push(b);assert.ok((await service.write([b.id])).results[0].ok);assert.equal(b.written.row,3);assert.ok(service.state.logs[0].backup.startsWith(path.join(root,'备份')+path.sep));assert.deepEqual(await fs.readFile(service.state.logs[0].backup),before);await store.save();});
test('三种层级与三种文件名格式组合；月份不补零，启动日期决定路径',()=>{for(const layout of A.LAYOUTS)for(const format of ['YYYY-MM-DD','YYYY.MM.DD','YYYYMMDD']){const parts=A.archiveParts('2023-01-07',{archiveLayout:layout,format});assert.equal(parts.length,layout==='root'?1:layout==='year'?2:3);assert.equal(parts.at(-1),M.dateName('2023-01-07',format));if(layout!=='root')assert.equal(parts[0],'2023年');if(layout==='year-month')assert.equal(parts[1],'1月份');}assert.throws(()=>A.archiveParts('2023-02-30',M.DEFAULTS));});
test('递归复用历史文件，切换层级和文件名仍追加原文件，跳过备份副本',async t=>{const{root,service}=await fixture(t);const old=path.join(root,'2023年','1月份','旧表','2023.01.07.xlsx');await workbook(old);await workbook(path.join(root,'备份','2023-01-07.xlsx'));await service.saveSettings({archiveLayout:'root',format:'YYYYMMDD'});const r=rec({patient:'新增患者'});service.state.records.push(r);assert.equal((await service.plan([r.id])).groups[0].file,old);assert.ok((await service.write([r.id])).results[0].ok);assert.equal(r.written.row,3);await assert.rejects(fs.access(path.join(root,'20230107.xlsx')));});
test('多个同日文件阻止自动写入；明确选择后记住关联，重启继续复用',async t=>{const{root,store,service}=await fixture(t);const a=path.join(root,'旧目录','2023-01-07.xlsx'),b=path.join(root,'2023年','1月份','2023-01-07.xlsx');await workbook(a);await workbook(b);const r=rec({patient:'新增患者'});service.state.records.push(r);const blocked=await service.plan([r.id]);assert.equal(blocked.groups.length,0);assert.deepEqual(blocked.blocked[0].candidates,[a,b].sort());await service.selectArchive(r.id,b);assert.equal((await service.plan([r.id])).groups[0].file,b);assert.ok((await service.write([r.id])).results[0].ok);const reopened=await new Store().init(store.file);try{const next=new Service(reopened,template);const r2=rec({patient:'另一个患者'});next.state.records.push(r2);assert.equal((await next.plan([r2.id])).groups[0].file,b);}finally{reopened.close();}});
test('选择同日其他项目文件会创建新项目工作表，不追加到错误项目表',async t=>{const{root,service}=await fixture(t);const a=path.join(root,'甲','2023-01-07.xlsx'),b=path.join(root,'乙','2023-01-07.xlsx');await workbook(a,[rec({project:'OTHER'})]);await workbook(b);const r=rec({patient:'新增患者'});service.state.records.push(r);await service.selectArchive(r.id,a);assert.equal(service.state.projects[0].binding.sheet,null);assert.ok((await service.write([r.id])).results[0].ok);assert.equal(r.written.sheet,'启动项目2');});
test('候选已删除、不同日期或错误模板时不保存关联',async t=>{const{root,service}=await fixture(t);const r=rec();service.state.records.push(r);const wrong=path.join(root,'2024-01-07.xlsx');await workbook(wrong);await assert.rejects(service.selectArchive(r.id,wrong),/候选文件已变化/);const broken=path.join(root,'2023-01-07.xlsx');await fs.writeFile(broken,'not an Excel file');await assert.rejects(service.selectArchive(r.id,broken));assert.equal(service.state.projects.length,0);assert.equal((await service.plan([r.id])).groups.length,0);});
test('目录链接不能将新建文件或备份写到总目录外；普通预览不创建文件',async t=>{const{temp,root,service}=await fixture(t);const outside=path.join(temp,'outside');await fs.mkdir(outside);await fs.symlink(outside,path.join(root,'2023年'),'dir');const r=rec();service.state.records.push(r);const plan=await service.plan([r.id]);assert.equal(plan.groups.length,0);assert.match(plan.blocked[0].errors[0],/根目录/);await assert.rejects(fs.access(path.join(outside,'1月份')));await fs.unlink(path.join(root,'2023年'));const existing=path.join(root,'2023-01-07.xlsx');await workbook(existing);const before=await fs.readFile(existing);await fs.symlink(outside,path.join(root,'备份'),'dir');const result=await service.write([r.id]);assert.equal(result.results[0].ok,false);assert.deepEqual(await fs.readFile(existing),before);});
test('旧版数据库原字节备份一次；保持记录、设置、关联、日志；旧目录不自动嵌套',async t=>{const temp=await fs.mkdtemp(path.join(os.tmpdir(),'archive-upgrade-'));t.after(()=>fs.rm(temp,{recursive:true,force:true}));const file=path.join(temp,'register.sqlite');let old=await new Store().init(file);delete old.state.appVersion;old.state.settings={root:'E:\\临床试验工作量统计2026年起\\2023年\\1月份',format:'YYYY.MM.DD',identity:'hospital',required:['project','start','hospital']};old.state.records=[rec({hospital:'000123',written:{file:'legacy.xlsx',sheet:'启动项目1',row:2}})];old.state.projects=[{id:'p',project:'DEMO-101',binding:{file:'legacy.xlsx',sheet:'启动项目1'}}];old.state.logs=[{id:'log',file:'legacy.xlsx',status:'success'}];const beforeState=JSON.parse(JSON.stringify(old.state));await old.save();old.close();const bytes=await fs.readFile(file);const upgraded=await new Store().init(file);assert.deepEqual(await fs.readFile(upgraded.state.upgradeBackup),bytes);for(const key of ['records','projects','logs'])assert.deepEqual(upgraded.state[key],beforeState[key]);assert.equal(upgraded.state.settings.root,beforeState.settings.root);assert.equal(upgraded.state.settings.archiveLayout,'root');assert.deepEqual(upgraded.state.settings.required,beforeState.settings.required);assert.equal(upgraded.state.archiveSetupPending,true);upgraded.close();const restarted=await new Store().init(file);restarted.close();assert.equal((await fs.readdir(temp)).filter(n=>n.includes('before-v1.6.0')).length,1);});
test('恢复旧版备份后仍迁移旧设置；保存新规则并重启保持',async t=>{const{temp,root,store,service}=await fixture(t);const backup=path.join(temp,'old.sqlite');const old=await new Store().init(backup);delete old.state.settings.archiveLayout;old.state.settings.root=root;await old.save();old.close();await store.restore(backup);assert.equal(store.state.settings.archiveLayout,'root');assert.equal(store.state.archiveSetupPending,true);await service.saveSettings({archiveLayout:'year-month'});assert.equal(store.state.archiveSetupPending,false);const again=await new Store().init(store.file);assert.equal(again.state.settings.archiveLayout,'year-month');again.close();});
test('年月目录内WPS占用和软件锁仍阻止写入',async t=>{const{root,service}=await fixture(t);const r=rec();service.state.records.push(r);const file=path.join(root,'2023年','1月份','2023-01-07.xlsx');await fs.mkdir(path.dirname(file),{recursive:true});const marker=path.join(path.dirname(file),'~$2023-01-07.xlsx');await fs.writeFile(marker,'wps');assert.equal((await service.write([r.id])).results[0].ok,false);await fs.unlink(marker);await fs.writeFile(file+'.trial-lock','locked');assert.equal((await service.write([r.id])).results[0].ok,false);await assert.rejects(fs.access(file));});

test('原行更新、草稿恢复、文件冲突、同名不同号、备份和中断恢复',async t=>{
 const {service,store}=await fixture(t);
 const a=rec(),b=rec({hospital:'000987',cycle:'C1D8'});
 service.state.records.push(a,b);
 assert.ok((await service.write([a.id,b.id])).results[0].ok);
 const {file,sheet,row}=a.written, original=await fs.readFile(file);
 const candidate={blood:'0',vital:'4',patient:'示例甲',hospital:'009101',date:'2026-11-07',cycle:'',crc:'示例 & 助理'};
 const review=await service.reviewRevision(a.id,candidate);
 assert.equal(review.problem,'');
 await service.submitRevision(a.id,candidate,review.token,false);
 assert.equal(a.blood,'1');assert.deepEqual(await fs.readFile(file),original);
 const reopened=await new Store().init(store.file);
 assert.equal(reopened.state.records[0].revisionDraft.blood,'0');reopened.close();
 const marker=path.join(path.dirname(file),'~$'+path.basename(file));
 await fs.writeFile(marker,'');
 await assert.rejects(service.submitRevision(a.id,candidate,review.token,true),/使用/);
 await fs.unlink(marker);
 const external=await require('../src/row-update.cjs').update(original,a,{...a,blood:'3'},[{key:'blood',before:'1',after:'3'}]);
 await fs.writeFile(file,external.buffer);
 assert.match((await service.reviewRevision(a.id,candidate)).problem,/不一致/);
 await assert.rejects(service.submitRevision(a.id,candidate,review.token,true),/不一致/);
 assert.deepEqual(await fs.readFile(file),external.buffer);assert.equal(a.revisionDraft.blood,'0');
 await fs.writeFile(file,original);
 await service.submitRevision(a.id,candidate,review.token,true);
 assert.equal(a.written.row,row);assert.equal(a.written.sheet,sheet);assert.ok(!a.revisionDraft);
 assert.deepEqual(await fs.readFile(service.state.logs[0].backup),original);
 const parts=await X.load(await fs.readFile(file)),originalParts=await X.load(original);
 const sh=X.sheets(parts).find(s=>s.name===sheet),actual=X.existingRows(parts,sh);
 for(const part of Object.keys(originalParts))if(part!==sh.path)assert.deepEqual(parts[part],originalParts[part]);
 assert.equal(actual.length,2);assert.equal(actual[0].blood,'0');assert.equal(actual[0].hospital,'009101');assert.equal(actual[0].date,candidate.date);assert.equal(actual[0].cycle,undefined);assert.equal(actual[0].crc,candidate.crc);
 assert.deepEqual(actual[1],X.existingRows(originalParts,sh)[1]);assert.ok((await service.write([a.id])).blocked.length);
 const op=service.state.operations.at(-1);op.phase='pending';a.blood='1';a.revisionDraft={blood:'0'};service.state.logs.shift();
 await service.recover();assert.equal(a.blood,'0');assert.equal(a.revisionDraft,undefined);assert.equal(service.state.logs[0].kind,'update');
 assert.equal((await service.reviewRevision(a.id,{blood:'2'})).problem,'');
});
test('1.4.0 升级保留旧归档位置并备份旧数据库，旧记录可以直接更新和继续追加',async t=>{
 const {service,store}=await fixture(t);
 const r=rec();service.state.records.push(r);
 assert.ok((await service.write([r.id])).results[0].ok);
 store.state.appVersion='1.4.0';await store.save();
 const db=await fs.readFile(store.file),upgraded=await new Store().init(store.file);
 try{
  assert.deepEqual(await fs.readFile(upgraded.state.upgradeBackup),db);
  assert.equal(upgraded.state.appVersion,'1.6.0');
  const next=new Service(upgraded,template),values={blood:'',vital:'0'};
  const preview=await next.reviewRevision(r.id,values);
  assert.equal(preview.problem,'');await next.submitRevision(r.id,values,preview.token,true);
  const b=rec({patient:'另一位'});next.state.records.push(b);
  const result=await next.write([b.id]);assert.ok(result.results[0]?.ok,JSON.stringify(result));
  assert.equal(b.written.row,r.written.row+1);
  const old=next.state.records.find(x=>x.id===r.id);
  assert.equal(old.written.file,r.written.file);assert.equal(old.blood,'');
 }finally{upgraded.close();}
});
