const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),JSZip=require('jszip');
const M=require('../src/model.cjs'),T=require('../src/parse-template.cjs'),X=require('../src/xlsx.cjs'),{Store}=require('../src/store.cjs'),{Service}=require('../src/service.cjs');
const asset=path.join(__dirname,'../assets/template.xlsx');
const tail='/CRC协调员13800000000/PI研究员2026.05.20/采血2/心电图3/生命体征4/配置1/输注3';
const base='DEMO-001示例甲000123C6D1'+tail;
// Synthetic equivalents only: do not distribute patient names or phone numbers from user examples.
const examples=[
 ['DM001-XX-111-01示例甲000321C6D1'+tail,{project:'DM001-XX-111-01',patient:'示例甲',hospital:'000321',cycle:'C6D1',start:'2026-05-20'}],
 ['DMT-024 示例乙0006789C1D1/CRC协调员13800000000/PI研究员+2026.01.16/采血2/生命体征4/配置1/输注3',{project:'DMT-024',patient:'示例乙',hospital:'0006789',cycle:'C1D1',start:'2026-01-16',blood:'2',vital:'4',prep:'1',drug:'3'}],
 ['DM-10001-101示例丙C10D1/CRC协调员13800000000/PI研究员2024.5.29/心电图3',{project:'DM-10001-101',patient:'示例丙',hospital:'',cycle:'C10D1',start:'2024-05-29',ecg:'3'}],
 ['DM2025X0001示例丁C10D1/CRC：协调员13800000000/pi：研究员/2025.11.6/生命体征1/口服药',{project:'DM2025X0001',patient:'示例丁',hospital:'',cycle:'C10D1',pi:'研究员',crc:'协调员 / 13800000000',start:'2025-11-06',vital:'1',drug:''}],
 ['DEMO-005示例戊门诊EOT/CRC协调员13800000000/PI研究员20260401/采血1',{project:'DEMO-005',patient:'示例戊',hospital:'门诊',cycle:'EOT',start:'2026-04-01',blood:'1'}]
];
async function sheet(entries){const z=await JSZip.loadAsync(await fs.readFile(asset)),rows=new Map();for(const [ref,value]of entries){const n=+ref.match(/\d+/)[0];if(!rows.has(n))rows.set(n,[]);rows.get(n).push([ref,value]);}const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;');z.file('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+[...rows].sort((a,b)=>a[0]-b[0]).map(([n,cs])=>'<row r="'+n+'">'+cs.map(([ref,v])=>'<c r="'+ref+'" t="inlineStr"><is><t>'+esc(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>');return z.generateAsync({type:'nodebuffer'});}
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'compat132-')),store=await new Store().init(path.join(root,'db.sqlite')),service=new Service(store,asset),file=path.join(root,'schedule.xlsx');t.after(async()=>{store.close();await fs.rm(root,{recursive:true,force:true});});return{root,store,service,file};}
test('用户所列结构逐字段识别，缺失字段不推测，口服药不转成输注次数',()=>{for(const [raw,expected]of examples){const r=M.parse(raw,{arrangementDate:'2026-10-29'});for(const [key,value]of Object.entries(expected))assert.equal(r[key],value,key);assert.equal(r.date,'2026-10-29');assert.equal(r.parseMethod,'template');assert.equal(r.confirmed,false);}});
test('启动日期支持非补零、紧凑日期、斜杠、中文日期、大小写PI与中英文冒号的组合',()=>{
 const dates={'2026.5.20':'2026-05-20','20260401':'2026-04-01','2026-05-20':'2026-05-20','2026-5-20':'2026-05-20','2026/5/20':'2026-05-20','2026年5月20日':'2026-05-20','２０２６０４０１':'2026-04-01'};
 for(const [date,expected]of Object.entries(dates))for(const prefix of ['PI','pi:','Pi：'])for(const delimiter of ['','+','＋','/']){const r=M.parse(base.replace('PI研究员2026.05.20',prefix+'研究员'+delimiter+date));assert.equal(r.pi,'研究员');assert.equal(r.start,expected,prefix+delimiter+date);assert.equal(r.hospital,'000123');assert.deepEqual(r.issues,[]);}
});
test('项目编号中的短横线及常见相似字符不拆分项目、姓名、住院号或周期',()=>{
 for(const dash of ['-','－','–','—','‐','‑','‒','−']){const r=M.parse(examples[0][0].replaceAll('-',dash));assert.equal(r.project,'DM001-XX-111-01');assert.equal(r.patient,'示例甲');assert.equal(r.hospital,'000321');assert.equal(r.cycle,'C6D1');}
});
test('EOT与既有周期兼容，缺住院号时周期不落入住院号',()=>{
 for(const cycle of ['C10D1','c10d1','EOT','eot','出组','筛选期'])for(const hospital of ['','000123','门诊']){const r=M.parse(base.replace('000123C6D1',hospital+cycle));assert.equal(r.project,'DEMO-001');assert.equal(r.patient,'示例甲');assert.equal(r.hospital,hospital);assert.equal(r.cycle,cycle.toUpperCase());if(!hospital)assert.ok(r.issues.includes('模板字段未识别：住院号'));}
});
test('加号只作字段间分隔，CRC姓名与电话、PI和日期均保留',()=>{const r=M.parse('DEMO-001+示例甲+000123+C6D1/CRC：协调员+13800000000/PI：研究员+20260520/采血2/心电图3/生命体征4/配置1/输注3');assert.equal(r.patient,'示例甲');assert.equal(r.hospital,'000123');assert.equal(r.crc,'协调员 / 13800000000');assert.equal(r.pi,'研究员');assert.equal(r.start,'2026-05-20');assert.deepEqual(r.issues,[]);});
test('八位住院号与项目中的数字不误当紧凑启动日期',()=>{const r=M.parse(base.replace('DEMO-001','DEMO-20260401').replace('000123','20260520').replace('2026.05.20','20260401'));assert.equal(r.project,'DEMO-20260401');assert.equal(r.hospital,'20260520');assert.equal(r.start,'2026-04-01');});
test('独立日期只在PI相邻分段或明确启动日期标签下识别',()=>{
 for(const pi of ['PI研究员/备注待定/20260520','研究员/20260520']){const r=M.parse(base.replace('PI研究员2026.05.20',pi));assert.equal(r.start,'');}
 const r=M.parse(base.replace('PI研究员2026.05.20','PI研究员/启动日期：20260520'));assert.equal(r.start,'2026-05-20');assert.equal(r.pi,'研究员');
});
test('重复启动日期和PI不得静默选一个，无效日期不回退',()=>{
 for(const dates of ['PI研究员/20260520/20260401','PI研究员20260520/20260401']){const r=M.parse(base.replace('PI研究员2026.05.20',dates));assert.equal(r.start,'');assert.ok(r.issues.some(x=>x.includes('同一字段出现多次：启动日期')));}
 const r=M.parse(base.replace('PI研究员2026.05.20','PI研究员/PI另一位/20260520'));assert.equal(r.pi,'');assert.ok(r.issues.some(x=>x.includes('同一字段出现多次：PI姓名')));
 for(const date of ['20260230','20261301','2026-2-29','19000229']){const r=M.parse(base.replace('2026.05.20',date));assert.equal(r.start,'');assert.ok(r.issues.some(x=>x.includes('启动日期无效')));}
});
test('自定义头部换序与PI日期独立分段继续生效',()=>{
 const format=T.DEFAULT_TEMPLATE.replace('{项目名称}{患者姓名}{住院号} {用药周期}','{患者姓名} {住院号} {项目名称} {用药周期}').replace('PI{PI姓名}{启动日期}','PI{PI姓名}/{启动日期}');
 for(const hospital of ['','门诊','000123']){const sample=base.replace('DEMO-001示例甲000123C6D1','示例甲 '+hospital+' DEMO-001 EOT').replace('PI研究员2026.05.20','pi研究员/20260520');const r=M.parse(sample,{},[],format);assert.equal(r.project,'DEMO-001');assert.equal(r.hospital,hospital);assert.equal(r.patient,'示例甲');assert.equal(r.cycle,'EOT');assert.equal(r.start,'2026-05-20');}
});
test('缺住院号仍按原必填设置验证，不自动填入周期或门诊',()=>{const r=M.parse(examples[2][0],{arrangementDate:'2026-10-29'});assert.deepEqual(M.validate(r),[]);assert.ok(M.validate(r,{...M.DEFAULTS,required:[...M.DEFAULTS.required,'hospital']}).includes('住院号未填写'));});
test('正式导入和试解析一致，按安排日期筛选，真实Excel各列回读一致',async t=>{
 const f=await fixture(t);await f.service.saveSettings({root:f.root});await fs.writeFile(f.file,await sheet([['B1','周四20261029'],['C1','2026/10/30'],...examples.map(([raw],i)=>['B'+(i+2),raw]),['C2',base]]));
 const a=await f.service.analyze(f.file,2026,'',{scope:'date',targetDate:'2026-10-29'});assert.equal(a.records.length,examples.length);assert.equal(a.filtered.length,1);
 for(const r of a.records){const preview=f.service.previewParse(r.raw,T.DEFAULT_TEMPLATE,'2026-10-29');for(const k of [...M.FIELDS,'start'])assert.equal(r[k],preview[k],k);}
 await f.service.commitImport(a.token);const records=f.service.state.records;await f.service.confirm(records.map(r=>r.id),true);const written=await f.service.write(records.map(r=>r.id));assert.ok(written.results.every(x=>x.ok));
 for(const r of records){assert.ok(r.written.file.endsWith(r.start+'.xlsx'));const p=await X.load(await fs.readFile(r.written.file)),sh=X.sheets(p).find(s=>s.name===r.written.sheet),out=X.existingRows(p,sh).find(x=>x.row===r.written.row);for(const k of M.FIELDS)assert.equal(out[k]??'',r[k]??'',k);}
});
test('V1.3.1覆盖升级保留自定义模板、记录和归档关联，备份原数据库',async t=>{
 const f=await fixture(t);f.store.state.appVersion='1.3.1';f.store.state.settings.parseTemplate=T.DEFAULT_TEMPLATE.replace('PI{PI姓名}{启动日期}','PI{PI姓名}/{启动日期}');f.store.state.records=[{id:'kept',patient:'示例甲',hospital:'000123',written:{file:'history.xlsx',row:2},confirmed:true}];f.store.state.projects=[{id:'project',project:'DEMO-001',binding:{file:'history.xlsx',sheet:'启动项目1'}}];await f.store.save();const before=await fs.readFile(f.store.file),saved=JSON.parse(JSON.stringify(f.store.state));const next=await new Store().init(f.store.file);try{assert.equal(next.state.appVersion,'1.6.0');for(const key of ['settings','records','projects'])assert.deepEqual(next.state[key],saved[key]);assert.deepEqual(await fs.readFile(next.state.upgradeBackup),before);}finally{next.close();}
});

test('类似标签开头的项目编号及带短横线住院号仍按字段识别',()=>{
 for(const project of ['PI-001','CRC-001','ECG-001']){const r=M.parse(base.replace('DEMO-001示例甲000123C6D1',project+'示例甲C6D1'));assert.equal(r.project,project);assert.equal(r.hospital,'');assert.equal(r.cycle,'C6D1');}
 const r=M.parse(base.replace('000123','000-123'));assert.equal(r.hospital,'000-123');assert.equal(r.cycle,'C6D1');
});
