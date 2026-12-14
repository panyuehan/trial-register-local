const {_electron}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {Store}=require('../src/store.cjs'),X=require('../src/xlsx.cjs');

(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'date-export-flow-'));
 const store=await new Store().init(path.join(dir,'register.sqlite'));
 const a={id:'a',pi:'甲',project:'P',patient:'同名',hospital:'00012',date:'2026-11-03',arrangementDate:'2026-11-02',start:'2026-01-10',confirmed:false,vital:'0',blood:''};
 store.state.records=[a,{...a,id:'b',hospital:'00013',date:'2026-11-08',confirmed:true},{...a,id:'c',project:'Q',start:'2026-02-01',confirmed:true,written:{file:'archive.xlsx',sheet:'启动项目1',row:2,time:'2026-12-01T12:00:00Z'},revisionDraft:{vital:'5'}},{...a,id:'d',pi:'乙',patient:'另一人',date:'',hospital:''}];
 await store.save();store.close();
 const app=await _electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron'),args:['tests/desktop-harness.cjs','--no-sandbox','--disable-gpu','--headless','--ozone-platform=headless'],env:{...process.env,TRIAL_TEST_DATA:dir}});
 try{
  const p=await app.firstWindow();await p.setViewportSize({width:1380,height:920});
  const button=name=>p.getByRole('button',{name,exact:true}),menu=()=>p.getByRole('button',{name:/^日期范围/}).click();
  const stats=()=>p.locator('.summary b').allTextContents();
  await p.getByRole('heading',{name:'安排核对'}).waitFor();
  assert.deepEqual(await stats(),['2','3','4','2','1','1','1']);
  await p.getByLabel('按PI筛选').selectOption({label:'甲'});
  await menu();await p.getByLabel('开始日期').fill('2026-11-02');await p.getByLabel('结束日期').fill('2026-11-01');
  assert.ok(await button('应用筛选').isDisabled());await p.getByLabel('结束日期').fill('2026-11-02');
  await button('＋ 添加日期类型').click();await p.getByLabel('日期类型').nth(1).selectOption('start');
  await p.getByLabel('结束日期').nth(1).fill('2026-01-10');await p.getByText('按当前条件将显示 2 条安排').waitFor();
  await button('应用筛选').click();assert.deepEqual(await stats(),['1','1','2','1','1','0','0']);
  await menu();await button('清空日期条件').click();await button('取消').click();assert.equal(await p.locator('.date-chip').count(),2);
  await button('项目 › 患者').click();assert.equal(await p.locator('table.data').count(),0);
  const snap=()=>p.evaluate(()=>window.register.call('snapshot'));const before=await snap();
  const file=path.join(dir,'workbench.xlsx');
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},file);
  await button('导出列表 Excel').click();await p.getByText('2 条安排 · 12 个字段').waitFor();await button('保存 Excel').click();
  await p.getByText('已导出 2 条安排至',{exact:false}).waitFor();
  const parts=await X.load(await fs.readFile(file)),sheet=X.sheets(parts)[0],cs=X.cells(parts,sheet);
  assert.deepEqual(cs.filter(c=>c.col==='C').map(c=>c.value),['住院号','00012','00013']);
  assert.equal(Math.max(...cs.map(c=>c.row)),3);assert.deepEqual(await snap(),before);
  await button('写入当前筛选中已确认记录').click();
  // 写入前检查需等待主进程返回计划，点击按钮时对话框还不一定已渲染。
  const blockedNotice=p.getByRole('dialog').getByText(/以下 1 条不会写入/);
  await blockedNotice.waitFor({state:'visible'});
  assert.equal(await blockedNotice.count(),1);
  await button('返回核对').click();
  await menu();await button('清空日期条件').click();await button('＋ 添加日期类型').click();await p.getByLabel('日期类型').selectOption('written');await p.getByLabel('开始日期').fill('2040-01-01');await button('应用筛选').click();assert.deepEqual(await stats(),['0','0','0','0','0','0','0']);assert.ok(await button('导出列表 Excel').isDisabled());
  await p.locator('.date-chip').click();assert.equal((await stats())[2],'3');
  console.log('PASS seven stats, scopes, multi-range, cancel, collapsed export, actual workbook, no state change, zero results');
 }finally{await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
