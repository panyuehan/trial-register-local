const fs=require('node:fs/promises');
const path=require('node:path');
const JSZip=require('jszip');
const {validDate}=require('./model.cjs');
const {titles,listColumns,writeLabel}=require('./list-fields.cjs');
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const numeric=new Set(['blood','vital','ecg','prep']);
function escapeText(s) {
  return s.replace(/_x[0-9a-f]{4}_/gi,m=>'_x005F_'+m.slice(1))
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\uFFFE\uFFFF]/g,c=>'_x'+c.charCodeAt(0).toString(16).padStart(4,'0')+'_')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\r/g,'&#13;');
}
function fieldValue(record,key){
  if(key==='write')return writeLabel(record);
  if(key==='state')return record.confirmed?'已确认':'未确认';
  if(key==='contract')return '';
  return String(record[key]??'');
}
function cell(ref,key,value,header=false){
  if(value==='')return '';
  if(!header&&['date','start'].includes(key)&&validDate(value)){
    const day=Date.parse(value+'T00:00:00Z')/86400000+(value<'1900-03-01'?25568:25569);
    return '<c r="'+ref+'" s="2"><v>'+day+'</v></c>';
  }
  if(!header&&numeric.has(key)&&/^\d{1,15}$/.test(value))return '<c r="'+ref+'"><v>'+Number(value)+'</v></c>';
  if(value.length>32767)throw Error('有字段超过 Excel 单元格的字数限制');
  return '<c r="'+ref+'" t="inlineStr"'+(header?' s="1"':'')+'><is><t xml:space="preserve">'+escapeText(value)+'</t></is></c>';
}
function relationships(items){return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+items.map(([id,type,target])=>'<Relationship Id="'+id+'" Type="'+rel+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>';}
async function workbook(rows,keys){
  if(rows.length>1048575)throw Error('当前结果超过 Excel 工作表行数上限，请缩小筛选范围');
  const zip=new JSZip(),add=(name,body)=>zip.file(name,declaration+body);
  const col=i=>String.fromCharCode(65+i);
  function row(i,r){return '<row r="'+i+'">'+keys.map((k,j)=>cell(col(j)+i,k,r?fieldValue(r,k):titles[k],!r)).join('')+'</row>';}
  add('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+[['workbook','sheet.main'],['worksheets/sheet1','worksheet'],['styles','styles']].map(([p,t])=>'<Override PartName="/xl/'+p+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+t+'+xml"/>').join('')+'</Types>');
  add('_rels/.rels',relationships([['rId1','officeDocument','xl/workbook.xml']]));
  add('xl/workbook.xml','<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="安排明细" sheetId="1" r:id="rId1"/></sheets></workbook>');
  add('xl/_rels/workbook.xml.rels',relationships([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','styles','styles.xml']]));
  add('xl/styles.xml','<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" numFmtId="164" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  const widths=keys.map((k,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(['project','crc','drug'].includes(k)?24:15)+'" customWidth="1"/>').join('');
  add('xl/worksheets/sheet1.xml','<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+widths+'</cols><sheetData>'+row(1,null)+rows.map((r,i)=>row(i+2,r)).join('')+'</sheetData><autoFilter ref="A1:'+col(keys.length-1)+(rows.length+1)+'"/></worksheet>');
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
async function exportList(records,args,chooseFile){
  const {ids,full,patientView}=args;
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)throw Error('请选择有效的筛选结果');
  const byId=new Map(records.filter(r=>!r.hiddenAt).map(r=>[r.id,r]));
  const rows=ids.map(id=>byId.get(id));
  if(rows.some(r=>!r))throw Error('列表已变化，请重新打开导出窗口');
  const choice=await chooseFile(rows.length);
  if(!choice)return null;
  const target=path.extname(choice)?choice:choice+'.xlsx';
  if(path.extname(target).toLowerCase()!=='.xlsx')throw Error('请保存为 .xlsx 文件');
  const bytes=await workbook(rows,listColumns(full===true,patientView===true));
  let handle;
  try{handle=await fs.open(target,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('该文件名已存在，请为导出明细选择新的文件名。');throw e;}
  try{
    try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  }catch(e){await fs.rm(target,{force:true});throw e;}
  return {file:target,count:rows.length};
}
module.exports={exportList,workbook};
