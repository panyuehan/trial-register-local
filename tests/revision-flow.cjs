const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
const assert=require('node:assert/strict');
const {_electron}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {Store}=require('../src/store.cjs'),{Service}=require('../src/service.cjs');
const {FIELDS}=require('../src/model.cjs'),book=require('../src/xlsx.cjs');

(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'register-update-'));
 const store=await new Store().init(path.join(dir,'register.sqlite'));
 const service=new Service(store,path.resolve('assets/template.xlsx'));
 const root=path.join(dir,'archive');await fs.mkdir(root);
 await service.saveSettings({root});
 const blank=Object.fromEntries(FIELDS.map(k=>[k,'']));
 const make=(id,hospital,cycle)=>({...blank,id,project:'DEMO-P',patient:'示例患者',pi:'示例 PI',hospital,cycle,
     start:'2026-05-20',date:'2026-11-25',arrangementDate:'2026-11-25',blood:'1',confirmed:true});
 const a=make('a','001','C1D1'),b=make('b','002','C2D1');
 service.state.records.push(a,b);assert.ok((await service.write(['a','b'])).results[0].ok);
 const file=a.written.file;store.close();
 const app=await _electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron'),
    args:['tests/desktop-harness.cjs','--no-sandbox','--disable-gpu','--headless','--ozone-platform=headless'],env:{...process.env,TRIAL_TEST_DATA:dir}});
 try{
  const p=await app.firstWindow();await p.setViewportSize({width:1400,height:950});
  const button=name=>p.getByRole('button',{name,exact:true});
  await button('项目 › 患者').click();
  await p.locator('.project-toggle').click();
  assert.match(await p.locator('.patient-toggle').innerText(),/2 个住院号/);
  await p.locator('.patient-toggle').click();
  assert.equal(await p.locator('table.data tbody tr').count(),2);
  const original=await fs.readFile(file);
  await button('修改已写入记录').first().click();
  await p.locator('.sheet-detail').getByLabel(/采血次数/).fill('5');
  await button('核对更改').click();
  await button('保存为待更新').click();
  await p.getByLabel('记录筛选').selectOption('revision');await button('处理更改').click();
  assert.deepEqual(await fs.readFile(file),original);
  await button('核对更改').click();
  const marker=path.join(path.dirname(file),'~$'+path.basename(file));
  await fs.writeFile(marker,'');
  await button('确认更新原行').click();
  await p.getByRole('dialog').getByRole('alert').waitFor();
  assert.deepEqual(await fs.readFile(file),original);await fs.unlink(marker);
  await button('返回修改').click();await button('核对更改').click();
  await button('确认更新原行').click();await p.getByText('Excel 原行已更新并回读核对。').waitFor();
  const parts=await book.load(await fs.readFile(file)),sheet=book.sheets(parts).find(x=>x.name===a.written.sheet);
  assert.deepEqual(book.existingRows(parts,sheet).map(r=>[r.hospital,r.blood]),[['001','5'],['002','1']]);
  await p.getByLabel('记录筛选').selectOption('all');
  await p.getByLabel('按PI筛选').selectOption({label:'示例 PI'});
  assert.equal(await button('项目 › 患者').getAttribute('aria-pressed'),'true');
  await button('平铺').click();assert.equal(await p.locator('table.data tbody tr').count(),2);
  await button('写入记录').click();await p.getByText('更改明细').click();
  assert.match(await p.locator('.log').first().innerText(),/1 → 5/);
  console.log('PASS nested name groups, draft, lock after review, retry, original row and log');
 } finally {await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
