const fs=require('node:fs/promises'),path=require('node:path');const JSZip=require('jszip');const {DOMParser}=require('@xmldom/xmldom');const {FIELDS,LABELS,normalizeProject,hash,validDate}=require('./model.cjs');
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
function xml(s){if(/<!DOCTYPE|<!ENTITY/i.test(s))throw Error('不支持包含实体声明的工作簿');let bad=false;const d=new DOMParser({onError:(level)=>{if(level!=='warning')bad=true;}}).parseFromString(s,'text/xml');if(bad)throw Error('Excel XML结构损坏');return d;}
const elems=(n,t)=>Array.from(n.getElementsByTagName(t));const attr=(n,k)=>n.getAttribute(k);const escape=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
async function load(buf){if(buf.length>30*1024*1024)throw Error('文件超过30MB，请拆分后导入');const z=await JSZip.loadAsync(buf,{checkCRC32:true});const parts={};let size=0;for(const [n,v]of Object.entries(z.files)){if(v.dir)continue;const u=v._data?.uncompressedSize||0;if(u>80*1024*1024)throw Error('Excel解压后过大');size+=u;if(size>120*1024*1024)throw Error('Excel内容超过处理上限');parts[n]=await v.async('nodebuffer');}if(!parts['xl/workbook.xml'])throw Error('仅支持未加密的.xlsx文件');return parts;}
const str=(parts,p)=>parts[p]?.toString('utf8')||'';
function sheets(parts){const wb=xml(str(parts,'xl/workbook.xml')),rels=xml(str(parts,'xl/_rels/workbook.xml.rels'));const map=new Map(elems(rels,'Relationship').map(n=>[attr(n,'Id'),attr(n,'Target')]));return elems(wb,'sheet').map(n=>{const target=map.get(attr(n,'r:id'));if(!target)throw Error('工作表关联损坏');return{name:attr(n,'name'),id:attr(n,'sheetId'),rid:attr(n,'r:id'),path:target.startsWith('/')?target.slice(1):path.posix.normalize('xl/'+target)};});}
function shared(parts){if(!parts['xl/sharedStrings.xml'])return [];return elems(xml(str(parts,'xl/sharedStrings.xml')),'si').map(n=>elems(n,'t').map(t=>t.textContent).join(''));}
function cells(parts,sh){const ss=shared(parts),d=xml(str(parts,sh.path));return elems(d,'c').map(c=>{const v=elems(c,'v')[0]?.textContent||'';return {ref:attr(c,'r'),row:Number(attr(c,'r').match(/\d+/)?.[0]),col:attr(c,'r').replace(/\d/g,''),style:attr(c,'s')||'0',value:attr(c,'t')==='s'?ss[Number(v)]||'':attr(c,'t')==='inlineStr'?elems(c,'t').map(n=>n.textContent).join(''):v,formula:elems(c,'f').length>0};});}
function excelDate(value,parts){const wb=xml(str(parts,'xl/workbook.xml'));const epoch=elems(wb,'workbookPr')[0]?.getAttribute('date1904')==='1'?Date.UTC(1904,0,1):Date.UTC(1899,11,30);return new Date(epoch+Number(value)*86400000).toISOString().slice(0,10);}
function headerDate(value,year,parts,cell){
 const s=String(value).normalize('NFKC').trim();
 // Weekday is optional at either end; an explicit year always wins over the import year.
 const text=s.replace(/^(?:安排日期|日期)\s*[:：]?\s*/u,'').replace(/^(?:周|星期)[一二三四五六日天]\s*/u,'').replace(/\s*(?:周|星期)[一二三四五六日天]$/u,'').trim();
 const m=text.match(/^(?:(19\d{2}|20\d{2}|21\d{2})[年.\/-])?(\d{1,2})[月.\/-](\d{1,2})日?$/)||text.match(/^((?:19|20|21)\d{2})(\d{2})(\d{2})$/);
 if(m){const date=`${m[1]||year}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;return {date:validDate(date)?date:'',invalid:!validDate(date)};}
 // Excel serial values count as dates only when the cell uses a date style.
 if(/^\d+(?:\.\d+)?$/.test(s)&&parts&&cell){
  const doc=xml(str(parts,'xl/styles.xml')),xfs=elems(doc,'cellXfs')[0];
  const xf=xfs&&Array.from(xfs.childNodes).filter(n=>n.nodeName==='xf')[Number(cell.style)];
  const id=xf&&attr(xf,'numFmtId'),custom=elems(doc,'numFmt').find(n=>attr(n,'numFmtId')===id);
  const code=custom?attr(custom,'formatCode').replace(/"[^"]*"|\[[^\]]*\]/g,''):'';
  if((Number(id)>=14&&Number(id)<=17)||/[ymd]/i.test(code)&&/d/i.test(code)){
   const date=excelDate(s,parts);return {date:validDate(date)?date:'',invalid:!validDate(date)};
  }
 }
 return null;
}
async function readSchedule(buf,year,parseTemplate){
 const parts=await load(buf),out=[],skipped=[];const {isTemplateText,extract}=require('./parse-template.cjs');
 for(const sh of sheets(parts)){
  const cs=cells(parts,sh).sort((a,b)=>a.row-b.row||a.col.localeCompare(b.col));
  const headers=cs.filter(c=>!c.formula).map(c=>({...c,header:headerDate(c.value,year,parts,c)})).filter(c=>c.header);
  const colNumber=col=>[...col].reduce((n,ch)=>n*26+ch.charCodeAt(0)-64,0);
  const merges=elems(xml(str(parts,sh.path)),'mergeCell').map(m=>attr(m,'ref'));
  function forCell(c){
   const preceding=headers.filter(h=>h.row<c.row);
   if(!preceding.length)return {date:'',reason:'未找到上方安排日期表头'};
   const row=Math.max(...preceding.map(h=>h.row)),band=preceding.filter(h=>h.row===row);
   const same=band.find(h=>h.col===c.col||merges.some(range=>{const m=range.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);return m&&h.ref===m[1]+m[2]&&colNumber(c.col)>=colNumber(m[1])&&colNumber(c.col)<=colNumber(m[3]);}));
   // A single date heading in column A may apply to a day's block. In a multi-day
   // band, never borrow another column's date.
   const chosen=same||(band.length===1&&band[0].col==='A'?band[0]:null);
   return chosen?{date:chosen.header.date,reason:chosen.header.invalid?'安排日期表头无效':''}:{date:'',reason:'所在列没有对应日期表头'};
  }
  for(const c of cs){
   const s=c.value.trim();if(!s)continue;
   if(c.formula){skipped.push({sheet:sh.name,cell:c.ref,text:s,reason:'公式单元格未作为安排解析'});continue;}
   if(headers.some(h=>h.ref===c.ref))continue;
   if(isTemplateText(s)){skipped.push({sheet:sh.name,cell:c.ref,text:s,reason:'格式模板说明，不是患者安排'});continue;}
   // Chinese-first templates and reordered groups are also eligible.
   if(s.length>6000){skipped.push({sheet:sh.name,cell:c.ref,text:s.slice(0,100)+'…',reason:'单元格超过6000字，请拆分为独立安排'});continue;}
   const configured=parseTemplate?extract(s,parseTemplate):null;
   if((/CRC|PI|C\s*\d+\s*D\s*\d+|用药|给药|采血|抽血/i.test(s)||(configured?.values.project&&configured?.values.patient))&&!(/填写|内容包括|必须填写/.test(s))){
    const d=forCell(c);out.push({raw:s,sheet:sh.name,cell:c.ref,arrangementDate:d.date,dateIssue:d.reason});
   }else skipped.push({sheet:sh.name,cell:c.ref,text:s,reason:'标题、说明或无法识别的单元格，请复核'});
  }
 }
 return {entries:out,skipped};
}
function headerOK(parts,sh){const cs=cells(parts,sh);return FIELDS.every((k,i)=>cs.find(c=>c.ref===String.fromCharCode(70+i)+'1')?.value.replace(/\s/g,'')===LABELS[k].replace(/\s/g,''));}
function existingRows(parts,sh){const cs=cells(parts,sh),rows=new Map();for(const c of cs){if(c.row<2||!c.value)continue;const i=c.col.charCodeAt(0)-70;if(c.col.length===1&&i>=0&&i<FIELDS.length){if(!rows.has(c.row))rows.set(c.row,{});rows.get(c.row)[FIELDS[i]]=c.col==='K'&&/^\d+(\.\d+)?$/.test(c.value)?excelDate(c.value,parts):c.value;}}return [...rows].map(([row,r])=>({row,...r}));}
async function inspectFile(file){const p=await load(await fs.readFile(file));return sheets(p).map(sh=>({name:sh.name,valid:headerOK(p,sh),projects:[...new Set(existingRows(p,sh).map(r=>r.project).filter(Boolean))],rows:existingRows(p,sh).length}));}
function sheetRawCells(s){const map=new Map();for(const m of s.matchAll(/<c\b[^>]*\br="([A-Z]+\d+)"[^>]*(?:\/>|>[\s\S]*?<\/c>)/g))map.set(m[1],m[0]);return map;}
function dateStyle(parts){const p='xl/styles.xml',s=str(parts,p),d=xml(s),x=elems(d,'cellXfs')[0];if(!x)throw Error('缺少单元格样式');const list=Array.from(x.childNodes).filter(n=>n.nodeName==='xf');let i=list.findIndex(n=>['14','15','16','17','22'].includes(attr(n,'numFmtId')));if(i>=0)return i;i=list.length;parts[p]=Buffer.from(s.replace(/<cellXfs\b[^>]*>[\s\S]*?<\/cellXfs>/,block=>block.replace(/count="\d+"/,`count="${i+1}"`).replace('</cellXfs>','<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>')));return i;}
function newSheet(parts,base,name){const ss=sheets(parts);const vacant=ss.find(sh=>/^启动项目\d+$/.test(sh.name)&&cells(parts,sh).every(c=>!c.value&&!c.formula)&&!/<(?:drawing|sheetProtection|mergeCells)\b/.test(str(parts,sh.path)));const num=Math.max(...ss.map(s=>Number(s.id)),0)+1;let n=num;while(parts[`xl/worksheets/sheet${n}.xml`])n++;const p=vacant?vacant.path:`xl/worksheets/sheet${n}.xml`,rid='rIdTrial'+num;const source=str(parts,base.path);const header=source.match(/<row\b[^>]*\br="1"[^>]*>[\s\S]*?<\/row>/)?.[0];if(!header)throw Error('模板缺少第一行表头');const cols=source.match(/<cols\b[^>]*>[\s\S]*?<\/cols>/)?.[0]||'';parts[p]=Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}"><dimension ref="A1:Q30"/>${cols}<sheetData>${header}</sheetData><mergeCells count="2"><mergeCell ref="A1:E1"/><mergeCell ref="A2:E30"/></mergeCells></worksheet>`);if(vacant)return vacant;parts['xl/workbook.xml']=Buffer.from(str(parts,'xl/workbook.xml').replace('</sheets>',`<sheet name="${escape(name)}" sheetId="${num}" r:id="${rid}"/></sheets>`));parts['xl/_rels/workbook.xml.rels']=Buffer.from(str(parts,'xl/_rels/workbook.xml.rels').replace('</Relationships>',`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/></Relationships>`));parts['[Content_Types].xml']=Buffer.from(str(parts,'[Content_Types].xml').replace('</Types>',`<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`));return{name,path:p,id:String(num),rid};}
async function append(buffer,records,templateBuffer,bindings={}){const isNew=!buffer;const parts=await load(buffer||templateBuffer),original=Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,Buffer.from(v)]));if(parts['xl/vbaProject.bin'])throw Error('不支持宏工作簿');const changed=new Set(),result=[],style=dateStyle(parts);const compatible=sheets(parts).filter(s=>headerOK(parts,s));if(!compatible.length)throw Error('文件表头不符合登记模板，已停止写入');
for(const r of records){const canonical=normalizeProject(r.project);const matches=sheets(parts).filter(s=>headerOK(parts,s)&&existingRows(parts,s).some(x=>normalizeProject(x.project)===canonical));if(matches.length>1)throw Error('同一项目出现在多个工作表，请先明确关联');let sh=matches[0];if(bindings[canonical]){const bound=sheets(parts).find(s=>s.name===bindings[canonical]);if(!bound||!headerOK(parts,bound))throw Error('关联的工作表不存在或表头不匹配');if(sh&&sh.name!==bound.name)throw Error('项目关联与表内项目冲突');sh=bound;}
if(sh){const names=[...new Set(existingRows(parts,sh).map(x=>normalizeProject(x.project)).filter(Boolean))];if(names.some(p=>p!==canonical))throw Error('目标工作表含多个项目，不能自动追加');}else {sh=sheets(parts).find(s=>headerOK(parts,s)&&existingRows(parts,s).length===0);if(!sh){const ns=sheets(parts).map(s=>Number(s.name.match(/^启动项目(\d+)$/)?.[1]||0));sh=newSheet(parts,compatible[0],'启动项目'+(Math.max(0,...ns)+1));}}
let s=str(parts,sh.path);if(/<(?:sheetProtection|tableParts)\b/.test(s))throw Error('目标表受保护或含Excel结构化表，请另用普通登记模板');const prior=existingRows(parts,sh);if(prior.some(p=>FIELDS.every(k=>String(p[k]??'')===String(r[k]??''))))throw Error('目标Excel已有完全相同记录，已阻止重复追加');if(prior.some(p=>normalizeProject(p.project)===canonical&&p.patient===r.patient&&(!p.hospital||!r.hospital||p.hospital===r.hospital)&&p.date===r.date&&(p.cycle||'')===(r.cycle||''))&&!r.allowDuplicate)throw Error('Excel中已有同项目、患者、日期和周期的记录，请先核查是否重复');
const cs=cells(parts,sh);const max=Math.max(1,...cs.filter(c=>c.col.length===1&&c.col>='F'&&c.col<='Q'&&(c.value||c.formula)).map(c=>c.row));const row=max+1;if(row>1048576)throw Error('工作表行数已达上限');for(const m of elems(xml(s),'mergeCell')){const ref=attr(m,'ref');const mm=ref.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);if(mm&&Number(mm[2])<=row&&Number(mm[4])>=row&&!(mm[3].length===1&&mm[3]<'F'))throw Error('新增位置存在合并单元格，请检查模板');}
const old=sheetRawCells(s);let newcells='';for(let i=0;i<FIELDS.length;i++){const k=FIELDS[i],col=String.fromCharCode(70+i),ref=col+row;const prev=old.get(ref);if(prev&&cells(parts,sh).some(c=>c.ref===ref&&(c.value||c.formula)))throw Error('新增位置已有数据');const value=String(r[k]??'');if(value==='')continue;const oldStyle=cs.find(c=>c.ref===col+max)?.style||cs.find(c=>c.ref===col+'2')?.style||'0';const styleId=k==='date'?style:oldStyle;const numeric=['blood','vital','ecg','prep'].includes(k)||k==='date';let v=value;if(k==='date'){if(!validDate(v))throw Error('用药日期无效');const wb=xml(str(parts,'xl/workbook.xml'));const epoch=elems(wb,'workbookPr')[0]?.getAttribute('date1904')==='1'?Date.UTC(1904,0,1):Date.UTC(1899,11,30);v=String((Date.parse(v+'T00:00:00Z')-epoch)/86400000);}const cell=numeric?`<c r="${ref}" s="${styleId}"><v>${v}</v></c>`:`<c r="${ref}" s="${styleId}" t="inlineStr"><is><t xml:space="preserve">${escape(v)}</t></is></c>`;newcells+=cell;if(prev)s=s.replace(prev,'');}
const re=new RegExp(`<row\\b[^>]*\\br="${row}"[^>]*(?:\\/>|>[\\s\\S]*?<\\/row>)`);const found=s.match(re);if(found){const rowxml=found[0].endsWith('/>')?found[0].slice(0,-2)+'>'+newcells+'</row>':found[0].replace('</row>',newcells+'</row>');s=s.replace(found[0],rowxml);}else{const rowxml=`<row r="${row}">${newcells}</row>`;let inserted=false;s=s.replace(/<row\b[^>]*\br="(\d+)"/g,(all,n)=>{if(!inserted&&Number(n)>row){inserted=true;return rowxml+all;}return all;});if(!inserted)s=s.replace('</sheetData>',rowxml+'</sheetData>');}
s=s.replace(new RegExp(`<row\\b[^>]*\\br="${row}"[^>]*>[\\s\\S]*?<\\/row>`),block=>{const list=[...block.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"[^>]*(?:\/>|>[\s\S]*?<\/c>)/g)];const number=col=>[...col].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);const body=block.replace(/<c\b[^>]*(?:\/>|>[\s\S]*?<\/c>)/g,'');return body.replace('</row>',list.sort((a,b)=>number(a[1])-number(b[1])).map(m=>m[0]).join('')+'</row>');});
s=s.replace(/<dimension\b[^>]*\/>/,`<dimension ref="A1:Q${Math.max(row,30,...cs.map(c=>c.row))}"/>`);parts[sh.path]=Buffer.from(s);changed.add(sh.path);result.push({id:r.id,sheet:sh.name,row,project:r.project});}
// Existing nonempty cells and merge definitions must remain byte-identical.
for(const p of changed){if(!original[p])continue;const before=sheetRawCells(original[p].toString()),after=sheetRawCells(str(parts,p));const oldsh=sheets(original).find(sh=>sh.path===p);const occupied=new Set(cells(original,oldsh).filter(c=>c.value||c.formula).map(c=>c.ref));for(const ref of occupied)if(before.get(ref)!==after.get(ref))throw Error('历史单元格校验失败：'+ref);const merges=s=>s.match(/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/)?.[0]||'';if((occupied.size||merges(original[p].toString()))&&merges(original[p].toString())!==merges(str(parts,p)))throw Error('历史合并区域发生变化');}
const allowed=new Set([...changed,'xl/styles.xml','xl/workbook.xml','xl/_rels/workbook.xml.rels','[Content_Types].xml']);for(const [p,v]of Object.entries(original))if(!allowed.has(p)&&!v.equals(parts[p]))throw Error('无关文件部件发生变化');const z=new JSZip();for(const [n,b]of Object.entries(parts))z.file(n,b);const output=await z.generateAsync({type:'nodebuffer',compression:'DEFLATE'});const reread=await load(output);for(const loc of result){const row=existingRows(reread,sheets(reread).find(s=>s.name===loc.sheet)).find(x=>x.row===loc.row),r=records.find(x=>x.id===loc.id);if(!row||!FIELDS.every(k=>String(row[k]??'')===String(r[k]??'')))throw Error('新增行校验失败');}return{buffer:output,locations:result,isNew,beforeHash:buffer?hash(buffer):null,afterHash:hash(output)};}
module.exports={load,sheets,cells,existingRows,readSchedule,append,inspectFile,headerOK,str};
