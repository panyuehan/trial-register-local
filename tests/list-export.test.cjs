const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {matchesDates}=require('../ui/date-ranges.cjs');
const {titles,listColumns}=require('../src/list-fields.cjs');
const {exportList}=require('../src/list-export.cjs');
const {load,sheets,cells}=require('../src/xlsx.cjs');
const row={id:'A',project:'试验 & <甲>',patient:'示例',hospital:'000525',start:'2026-01-10',date:'2026-11-03',
 arrangementDate:'2026-11-02',written:{time:new Date(2026,11,1,0,5).toISOString()},crc:'=SUM(A1)',vital:0,blood:'',confirmed:true};
test('四种日期按各自的日期取交集，包含端点，本地午夜与空白值',()=>{
 const ranged=(type,from,to)=>({type,from,to});
 const rules=[ranged('arrangementDate','2026-11-02','2026-11-02'),ranged('start','','2026-01-10'),
   ranged('date','2026-11-03',''),ranged('written','2026-12-01','2026-12-01')];
 assert.ok(matchesDates(row,rules));assert.ok(!matchesDates({...row,written:null},rules));
 assert.ok(!matchesDates({...row,date:'2026-02-30'},rules));assert.ok(!matchesDates({...row,start:'2026-01-11'},rules));
 assert.ok(matchesDates({},[]));assert.ok(matchesDates({date:''},[ranged('date','','')]));
});
test('独立工作簿保留列顺序、文本、日期、空值和零，只导出指定明细',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'export-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const data=[row,{...row,id:'B',hospital:'000777',revisionDraft:{vital:'5'}},{...row,id:'C',hiddenAt:'old'}];
 const before=structuredClone(data),file=path.join(dir,'list.xlsx');
 const args={ids:['B','A'],full:true,patientView:false};
 assert.equal(await exportList(data,args,async()=>null),null);
 const result=await exportList(data,args,async()=>file);assert.equal(result.count,2);
 const bytes=await fs.readFile(file),parts=await load(bytes),[sh]=sheets(parts);
 assert.equal(sh.name,'安排明细');const dataCells=cells(parts,sh);
 assert.deepEqual(dataCells.filter(c=>c.row===1).map(c=>c.value),Object.values(titles));
 const field=ref=>dataCells.find(c=>c.ref===ref);
 assert.equal(field('E2').value,'000777');assert.equal(field('E3').value,'000525');
 assert.equal(field('D2').value,'=SUM(A1)');assert.equal(field('D2').formula,false);
 assert.equal(field('H2'),undefined);assert.equal(field('I2').value,'0');assert.equal(field('F2').style,'2');
 assert.equal(field('A2').value,row.project);assert.equal(field('O2').value,'待更新 Excel');
 await assert.rejects(exportList(data,args,async()=>file),/已存在/);
 await assert.rejects(exportList(data,{...args,ids:['C']},async()=>file),/已变化/);
 assert.deepEqual(await fs.readFile(file),bytes);assert.deepEqual(data,before);
 assert.ok(!listColumns(false,false).includes('hospital'));assert.ok(listColumns(false,true).includes('hospital'));
});
