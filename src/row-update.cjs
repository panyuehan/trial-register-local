const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { FIELDS, hash } = require('./model.cjs');
const { load, sheets, cells, existingRows, headerOK, str } = require('./xlsx.cjs');

const editable = FIELDS.filter(key => key !== 'project');
const counts = new Set(['blood', 'vital', 'ecg', 'prep']);
const value = (row, key) => String(row[key] ?? '');
const sameRow = (a,b) => FIELDS.every(key => value(a,key) === value(b,key));
const numberOf = col => [...col].reduce((n,c) => n * 26 + c.charCodeAt(0) - 64, 0);
const children = (node, name) => Array.from(node.getElementsByTagName(name));

async function inspect(buffer, record, next) {
  if (!buffer) throw Error('找不到原归档文件');
  const parts = await load(buffer);
  const {sheet, row} = record.written;
  const sh = sheets(parts).find(s => s.name === sheet);
  if (!sh || !headerOK(parts,sh) || !Number.isInteger(row) || row < 2)
    throw Error('原工作表、表头或行号已变化，请核对归档文件');
  const source = str(parts, sh.path);
  if (parts['xl/vbaProject.bin'] || /<(?:sheetProtection|tableParts)\b/.test(source))
    throw Error('原工作表受保护或含不支持的结构');
  const records = existingRows(parts, sh);
  const current = records.find(r => r.row === row);
  if (!current || !sameRow(current,record)) throw Error('Excel 原行与上次写入内容不一致，请核对原文件');
  if (records.some(r => r.row !== row && sameRow(r,record))) throw Error('表内存在完全相同的原记录，无法唯一核对');
  if (records.some(r => r.row !== row && sameRow(r,next))) throw Error('更改后将与另一行完全重复');
  const parsed = new DOMParser().parseFromString(source, 'text/xml');
  const target = children(parsed,'row').filter(el => el.getAttribute('r') === String(row));
  if (target.length !== 1) throw Error('原行无法唯一定位');
  const seen = new Set();
  for (const cell of children(target[0],'c')) {
    const ref = cell.getAttribute('r');
    if (seen.has(ref)) throw Error('归档行含重复单元格');
    seen.add(ref);
    if (/^[F-Q]\d+$/.test(ref) && children(cell,'f').length) throw Error('归档行含公式，请人工核对');
  }
  for (const merge of children(parsed,'mergeCell')) {
    const m = merge.getAttribute('ref').match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
    if (m && row >= +m[2] && row <= +m[4] && numberOf(m[1]) <= 17 && numberOf(m[3]) >= 6)
      throw Error('原行涉及合并单元格，请人工核对');
  }
  return {parts, sh, source, parsed, target:target[0], row};
}

async function update(buffer, record, next, changes) {
  const {parts, sh, source, parsed, target, row} = await inspect(buffer, record, next);
  const wb = new DOMParser().parseFromString(str(parts,'xl/workbook.xml'),'text/xml');
  const date1904 = children(wb,'workbookPr')[0]?.getAttribute('date1904');
  // Use the existing row's offsets so other worksheet XML, including extensions,
  // stays byte-for-byte intact outside this row.
  const pattern = new RegExp('<row\\b(?=[^>]*\\br="'+row+'")[^>]*>[\\s\\S]*?<\\/row>','g');
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error('原行 XML 无法唯一定位');
  for (const {key, after} of changes) {
    const col = String.fromCharCode(70 + FIELDS.indexOf(key));
    const ref = col + row;
    let cell = children(target, 'c').find(c => c.getAttribute('r') === ref);
    if (!cell) {
      cell = parsed.createElementNS(target.namespaceURI,'c');
      cell.setAttribute('r',ref);
      const following = children(target,'c').find(c => numberOf(c.getAttribute('r').replace(/\d/g,'')) > numberOf(col));
      target.insertBefore(cell,following || Array.from(target.childNodes).find(n=>n.localName==='extLst') || null);
    }
    for (const n of Array.from(cell.childNodes)) {
      if (n.nodeType===1 && !['v','is'].includes(n.localName)) throw Error('目标单元格包含特殊内容，请人工核对');
      cell.removeChild(n);
    }
    cell.removeAttribute('t');
    const add = (parent, name) => parent.appendChild(parsed.createElementNS(target.namespaceURI,name));
    if (!after) continue;
    if (key==='date' || counts.has(key)) {
      let data=after;
      if(key==='date'){
        // Missing date cells have no existing date format. Inline ISO text is
        // unambiguous in WPS/Excel in this case.
        const original = cells(parts,sh).find(c=>c.ref===ref);
        if (!original || !/^\d+(?:\.\d+)?$/.test(original.value)) {
          cell.setAttribute('t','inlineStr');add(add(cell,'is'),'t').textContent=after;continue;
        }
        const epoch=['1','true'].includes(date1904)?Date.UTC(1904,0,1):Date.UTC(1899,11,30);
        data=String((Date.parse(after+'T00:00:00Z')-epoch)/86400000);
      }
      add(cell,'v').textContent=data;
    } else {
      cell.setAttribute('t','inlineStr');
      const text=add(add(cell,'is'),'t');text.setAttribute('xml:space','preserve');text.textContent=after;
    }
  }
  const replaced=new XMLSerializer().serializeToString(target);
  parts[sh.path]=Buffer.from(source.replace(pattern,()=>replaced));
  const zip=new JSZip();
  for (const [name,bytes] of Object.entries(parts)) zip.file(name,bytes);
  const output=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
  const reread=await load(output);
  const result=existingRows(reread,sh).find(r=>r.row===row);
  if(!result || !sameRow(result,next)) throw Error('原行更新后回读校验失败');
  return {buffer:output, beforeHash:hash(buffer), afterHash:hash(output),kind:'update',
    locations:[{id:record.id,project:record.project,sheet:sh.name,row,changes}]};
}
module.exports={editable, inspect, update};
