// Declarative placeholders only: no user-supplied regular expressions or code.
const DEFAULT_TEMPLATE='{项目名称}{患者姓名}{住院号} {用药周期}/CRC{CRC姓名}{电话}/PI{PI姓名}{启动日期}/采血{采血次数}/心电图{心电图次数}/生命体征{生命体征次数}/配置{配置次数}/输注次数{治疗输注次数}';
const TOKENS={
 '项目名称':['project','[A-Za-z0-9ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][A-Za-z0-9_.\\-ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]{0,79}'],
 '患者姓名':['patient','[\\p{Script=Han}·]{2,12}'],
 '住院号':['hospital','(?:门诊|[0-9][0-9A-Za-z\\-]{0,29})'],
 '用药周期':['cycle','(?:出组|筛选期|EOT|C\\s*\\d{1,4}(?:\\s*D\\s*\\d{1,4})?)'],
 'CRC姓名':['crcName','[\\p{Script=Han}·]{2,12}'],
 '电话':['phone','1\\d{10}'],
 'PI姓名':['pi','[\\p{Script=Han}·]{2,12}'],
 '启动日期':['start','(?:19|20|21)\\d{2}(?:-\\d{1,2}-\\d{1,2}|\\d{4})'],
 ...Object.fromEntries([['采血次数','blood'],['心电图次数','ecg'],['生命体征次数','vital'],['配置次数','prep'],['治疗输注次数','infusion']].map(([n,k])=>[n,[k,'(?:\\d{1,5}|[零一二两三四五六七八九十]{1,3})']])),
 '药物名称':['drug','[^/]{1,120}?']
};
const COUNT=new Set(['blood','ecg','vital','prep','infusion']);
function normalized(s){return String(s).normalize('NFKC').replace(/[－–—‐‑‒−﹣]/g,'-').replace(/(?:19|20|21)\d{2}[年./-]\d{1,2}[月./-]\d{1,2}日?/g,d=>d.replace(/[年月./]/g,'-').replace(/日$/,'')).trim();}
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function literal(s){return s.split(/(\s+|\+)/).filter(Boolean).map(p=>/^(?:\s+|\+)$/.test(p)?'[\\s+]*':escape(p)).join('');}
function compile(template=DEFAULT_TEMPLATE, omitted=[]){
 if(typeof template!=='string'||template.length>2000||!template.trim())throw Error('解析模板不能为空且不能超过2000字');
 const names=[...template.matchAll(/\{([^{}]+)\}/g)].map(m=>m[1]);
 if(names.some(n=>!TOKENS[n]))throw Error('模板含未知字段，请使用页面列出的字段名');
 if(new Set(names).size!==names.length)throw Error('模板中同一字段不能重复');
 if(['项目名称','患者姓名','启动日期'].some(n=>!names.includes(n)))throw Error('模板必须包含项目名称、患者姓名和启动日期');
 if(/[{}]/.test(template.replace(/\{[^{}]+\}/g,'')))throw Error('模板花括号不完整');
 return normalized(template).split('/').map(part=>{
  if(!part.trim())throw Error('模板中不能有空的分段');
  let pattern='',last=0,keys=[];
  for(const m of part.matchAll(/\{([^{}]+)\}/g)){
   const [key,regex]=TOKENS[m[1]];
   // Partial recognition applies only within an identity group, respecting configured order.
   if(omitted.includes(key)&&part.includes('{患者姓名}')){pattern+=literal(part.slice(last,m.index));last=m.index+m[0].length;continue;}
   const gap=COUNT.has(key)?'\\s*':'[\\s+]*';
   pattern+=literal(part.slice(last,m.index))+gap+'(?<'+key+'>'+regex+')'+(COUNT.has(key)?'\\s*(?:次)?':'')+gap;keys.push(key);last=m.index+m[0].length;
  }
  pattern+=literal(part.slice(last));
  if(!keys.length)throw Error('每个模板分段必须含至少一个字段');
  return {regex:new RegExp('^'+pattern+'$','iu'),keys};
 });
}
function count(s){
 if(/^\d+$/.test(s))return String(Number(s));
 const map={零:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
 if(s in map)return String(map[s]);
 const m=s.match(/^([一二两三四五六七八九]?)十([一二三四五六七八九]?)$/);
 return m?String((m[1]?map[m[1]]:1)*10+(m[2]?map[m[2]]:0)):'';
}
const SEMANTIC=[
 ['blood',/^(?:采血|抽血)(?:次数)?\s*[:：]?\s*(\d{1,5}|[零一二两三四五六七八九十]{1,3})\s*次?$/u],
 ['ecg',/^(?:心电图|ECG)(?:次数)?\s*[:：]?\s*(\d{1,5}|[零一二两三四五六七八九十]{1,3})\s*次?$/iu],
 ['vital',/^生命体征(?:次数)?\s*[:：]?\s*(\d{1,5}|[零一二两三四五六七八九十]{1,3})\s*次?$/u],
 ['prep',/^(?:药物)?(?:配置|配制)(?:次数)?\s*[:：]?\s*(\d{1,5}|[零一二两三四五六七八九十]{1,3})\s*次?$/u],
 ['infusion',/^(?:治疗)?输注(?:次数)?\s*[:：]?\s*(\d{1,5}|[零一二两三四五六七八九十]{1,3})\s*次?$/u],
];
const COUNT_PREFIXES=SEMANTIC.map(([key,re])=>[key,new RegExp(re.source.slice(0,-1),re.flags)]);
function adjacentCounts(part){
 const groups=[];let remaining=part;
 while(remaining){
  let found=false;
  for(const [key,re]of COUNT_PREFIXES){const m=remaining.match(re);if(m){groups.push({[key]:m[1]});remaining=remaining.slice(m[0].length).trim();found=true;break;}}
  if(!found)return null;
 }
 return groups.length>1?groups:null;
}
function extract(raw,template=DEFAULT_TEMPLATE){
 const rules=compile(template),partialRules=[['hospital'],['cycle'],['hospital','cycle']].map(omitted=>compile(template,omitted).filter(r=>r.keys.includes('patient'))),s=normalized(raw),parts=s.split('/').map(p=>p.trim());
 if(parts.length<2)return null;
 const values={},issues=[],seen=new Set(),blocked=new Set();let matched=0,piDateContext=false;
 function assign(groups){for(const [key,value]of Object.entries(groups)){if(value==null)continue;if(seen.has(key)){blocked.add(key);delete values[key];issues.push('同一字段出现多次：'+Object.keys(TOKENS).find(n=>TOKENS[n][0]===key)+'，请人工核对');}else{seen.add(key);values[key]=value;}}}
 // Match each group by its contents, so labeled groups may move independently.
 for(let i=0;i<parts.length;i++){
  const part=parts[i];if(!part){piDateContext=false;issues.push('第'+(i+1)+'段为空，请核对缺失字段');continue;}
  const followsPI=piDateContext;piDateContext=false;
  let groups=null;
  const candidates=rules.map(rule=>({rule,match:part.match(rule.regex)})).filter(x=>x.match);
  if(candidates.length===1)groups=candidates[0].match.groups;
  else if(candidates.length>1){const position=candidates.find(c=>c.rule===rules[i]);if(position)groups=position.match.groups;}
  if(!groups){
   // Only accept concatenated counts when every character belongs to a labeled count.
   const adjacent=adjacentCounts(part);
   if(adjacent){for(const group of adjacent)assign(group);matched++;continue;}
   for(const [key,re]of SEMANTIC){const m=part.match(re);if(m){groups={[key]:m[1]};break;}}
   if(!groups){let m=part.match(/^CRC\s*:?[\s+]*([\p{Script=Han}·]{2,12})\s*[+ ,]*\s*(1\d{10})?$/iu);if(m)groups={crcName:m[1],phone:m[2]||''};}
   if(!groups){const re=new RegExp('^PI\\s*:?[\\s+]*([\\p{Script=Han}·]{2,12}?)[\\s+]*(?:启动(?:日期|时间)?\\s*:?[\\s+]*)?('+TOKENS['启动日期'][1]+')?$','iu');const m=part.match(re);if(m){groups={pi:m[1],start:m[2]};piDateContext=true;}}
   // A bare date is a start date only in the PI group, or when explicitly configured.
   if(!groups){const m=part.match(new RegExp('^(启动(?:日期|时间)?\\s*:?[\\s+]*)?('+TOKENS['启动日期'][1]+')$','iu'));if(m&&(m[1]||followsPI)){groups={start:m[2]};piDateContext=followsPI;}}
  }
  // Explicit labels win over partial identity patterns (e.g. PI姓名 or 输注3).
  if(!groups&&!/^(?:(?:PI|CRC|ECG)(?=[\s+:\p{Script=Han}])|启动|采血|抽血|心电图|生命体征|配置|配制|药物|治疗|输注)/iu.test(part)){
   for(const variants of partialRules){const partial=variants.map(r=>part.match(r.regex)).filter(Boolean);if(partial.length===1){groups=partial[0].groups;break;}}
  }
  if(groups){if(groups.pi)piDateContext=true;assign(groups);matched++;}else issues.push('第'+(i+1)+'段未按模板识别，请对照原文补充');
 }
 if(!matched)return null;
 for(const key of blocked)delete values[key];
 for(const key of COUNT)if(key in values){const v=count(values[key]);if(v==='')issues.push('次数无法确定：'+Object.keys(TOKENS).find(n=>TOKENS[n][0]===key));values[key]=v;}
 if(values.cycle)values.cycle=values.cycle.replace(/\s/g,'').toUpperCase();
 if(values.start){const m=values.start.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)||values.start.match(/^(\d{4})(\d{2})(\d{2})$/);values.start=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;const d=new Date(values.start+'T12:00:00Z');if(isNaN(d)||d.toISOString().slice(0,10)!==values.start){values.start='';issues.push('启动日期无效，请补齐具体年月日');}}
 if('crcName'in values||'phone'in values)values.crc=[values.crcName,values.phone].filter(Boolean).join(' / ');
 if('infusion'in values){if(values.drug)issues.push('同时填写了药物名称和输注次数，请核对药物名称列');else values.drug=values.infusion;}
 const expected=rules.flatMap(r=>r.keys);for(const k of expected)if(!values[k]){if(values[k]==='0')continue;issues.push('模板字段未识别：'+Object.keys(TOKENS).find(n=>TOKENS[n][0]===k));}
 return {values,issues};
}
function isTemplateText(raw){if(/\{(?:项目名称|患者姓名|启动日期)\}/.test(raw))return true;if(!/\d/.test(raw)&&/项目(?:名称|编码)/.test(raw)&&/(?:患者|受试者)姓名/.test(raw)&&/CRC姓名|PI姓名|采血次数/.test(raw))return true;return /项目(?:名称|编码).*患者姓名.*(?:住院号|用药周期)/s.test(raw)&&/(?:CRC姓名|PI姓名|采血次数)/.test(raw);}
module.exports={DEFAULT_TEMPLATE,TOKENS,compile,extract,isTemplateText,normalized};
