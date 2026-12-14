const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {_electron}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),{Store}=require('../src/store.cjs'),M=require('../src/model.cjs'),X=require('../src/xlsx.cjs');
(async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'trial-upgrade-ui-')),root=path.join(temp,'临床试验工作量统计2026年起'),month=path.join(root,'2023年','1月份'),data=path.join(temp,'data');
 await fs.mkdir(month,{recursive:true});
 const r={id:'pending-record',...Object.fromEntries([...M.FIELDS,'start'].map(k=>[k,''])),project:'DEMO-101',patient:'示例新增',hospital:'000123',date:'2026-10-22',cycle:'C1D1',start:'2023-01-07',blood:'1',confirmed:true};
 const template=await fs.readFile('assets/template.xlsx'),contents=(await X.append(null,[{...r,id:'old',patient:'历史患者'}],template)).buffer;
 const chosen=path.join(month,'2023-01-07.xlsx'),other=path.join(root,'其他归档','2023-01-07.xlsx');await fs.mkdir(path.dirname(other));await fs.writeFile(chosen,contents);await fs.writeFile(other,contents);
 const db=path.join(data,'register.sqlite'),old=await new Store().init(db);delete old.state.appVersion;old.state.settings={root:month,format:'YYYY-MM-DD',identity:'patient',required:['project','start','patient','date']};old.state.records=[r];await old.save();old.close();const oldBytes=await fs.readFile(db);
 async function launch(){return _electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron'),args:['tests/desktop-harness.cjs','--no-sandbox','--disable-gpu','--headless','--ozone-platform=headless'],env:{...process.env,TRIAL_TEST_DATA:data},timeout:15000});}
 let app=await launch();const errors=[],network=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())});
  await page.getByText('已升级到 V1.6.0，原有数据已自动备份。',{exact:true}).waitFor();
  let snapshot=await page.evaluate(()=>window.register.call('snapshot'));assert.equal(snapshot.settings.root,month);assert.equal(snapshot.settings.archiveLayout,'root');assert.deepEqual(await fs.readFile(snapshot.upgradeBackup),oldBytes);
  await page.getByRole('button',{name:'前往归档设置'}).click();await page.getByLabel('按年份＋月份',{exact:false}).check();
  await app.evaluate(({dialog},root)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]})},root);
  await page.getByRole('button',{name:'更换文件夹'}).click();await page.getByText('已选择总文件夹，请确认归档方式后点击保存设置。',{exact:false}).waitFor();
  assert.equal((await page.evaluate(()=>window.register.call('snapshot'))).settings.root,month);
  await page.getByRole('button',{name:'保存设置',exact:true}).click();await page.getByText('设置已保存。',{exact:false}).waitFor();
  assert.equal(await page.getByText('已升级到 V1.6.0，原有数据已自动备份。',{exact:true}).count(),0);
  await page.getByRole('button',{name:'工作台',exact:true}).click();await page.getByRole('button',{name:'写入当前筛选中已确认记录'}).click();
  await page.getByRole('button',{name:'选择归档文件',exact:true}).click();await page.getByLabel(chosen,{exact:true}).check();await page.getByRole('button',{name:'使用此文件'}).click();
  await page.getByRole('dialog',{name:'选择本项目的归档文件'}).waitFor({state:'hidden'});await page.getByRole('button',{name:'确认写入 Excel'}).click();await page.getByText('已成功写入1条。',{exact:false}).waitFor();
  snapshot=await page.evaluate(()=>window.register.call('snapshot'));assert.equal(snapshot.records[0].written.file,chosen);assert.equal(snapshot.records[0].written.row,3);assert.deepEqual(await fs.readFile(other),contents);assert.equal(errors.length,0);assert.equal(network.length,0);
  await app.close();app=await launch();const restarted=await app.firstWindow();await restarted.getByRole('heading',{name:'安排核对'}).waitFor();const after=await restarted.evaluate(()=>window.register.call('snapshot'));assert.equal(after.settings.archiveLayout,'year-month');assert.equal(after.settings.root,root);assert.equal(after.records[0].written.row,3);assert.equal(after.projects[0].binding.file,chosen);assert.equal((await fs.readdir(data)).filter(n=>n.includes('before-v1.6.0')).length,1);
  console.log(JSON.stringify({passed:true,legacyDataPreserved:true,backupByteIdentical:true,candidateSelection:true,restartPersistence:true,errors,externalRequests:network}));
 }finally{await app.close();await fs.rm(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
