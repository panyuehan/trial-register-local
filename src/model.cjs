const crypto=require('node:crypto');
const T=require('./parse-template.cjs');
const FIELDS=['project','pi','crc','patient','hospital','date','cycle','blood','vital','ecg','prep','drug'];
const LABELS={project:'项目名称',pi:'PI',crc:'CRC姓名/电话',patient:'患者姓名',hospital:'住院号',date:'用药日期',cycle:'用药周期',blood:'采血次数',vital:'生命体征次数',ecg:'心电图次数',prep:'配置次数',drug:'药物名称（口服/静脉）',start:'启动日期'};
const DEFAULTS={root:'',archiveLayout:'year-month',format:'YYYY-MM-DD',required:['project','patient','start','date'],identity:'patient',parseTemplate:T.DEFAULT_TEMPLATE};
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const normalizeProject=s=>String(s||'').normalize('NFKC').trim().replace(/[－–—]/g,'-').replace(/\s+/g,'').toUpperCase();
function validDate(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return false;const d=new Date(s+'T12:00:00Z');return !isNaN(d)&&d.toISOString().slice(0,10)===s&&Number(s.slice(0,4))>=1900&&Number(s.slice(0,4))<=2199;}
function dateFrom(s){const m=String(s).match(/(20\d{2}|19\d{2})[年.\/-](\d{1,2})[月.\/-](\d{1,2})日?/);if(!m)return '';const d=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;return validDate(d)?d:'';}
function dateName(d,format){if(!validDate(d))throw Error('启动日期必须补齐为有效年月日');if(!['YYYY-MM-DD','YYYY.MM.DD','YYYYMMDD'].includes(format))throw Error('不支持的文件日期格式');return(format==='YYYY.MM.DD'?d.replaceAll('-','.'):format==='YYYYMMDD'?d.replaceAll('-',''):d)+'.xlsx';}
function validate(r,settings=DEFAULTS){const errors=[];for(const k of new Set(['project','start',settings.identity||'patient',...(settings.required||[])])){if(!String(r[k]??'').trim())errors.push(LABELS[k]+'未填写');}for(const k of ['start','date'])if(r[k]&&!validDate(r[k]))errors.push(LABELS[k]+'不是有效完整日期');for(const k of ['blood','vital','ecg','prep'])if(r[k]!==''&&r[k]!=null&&!/^\d+$/.test(String(r[k])))errors.push(LABELS[k]+'必须为非负整数');return errors;}
function duplicateKey(r){return hash(JSON.stringify([normalizeProject(r.project),r.patient,r.hospital,r.date,r.cycle,r.start]));}
function parse(raw,meta={},projects=[],template=T.DEFAULT_TEMPLATE){const original=String(raw),s=original.replace(/[，；]/g,',').replace(/[：]/g,':').trim();const r={id:crypto.randomUUID(),...Object.fromEntries([...FIELDS,'start'].map(k=>[k,''])),raw:original,...meta,confirmed:false,written:null,issues:[],provenance:{}};
const p=s.match(/^([A-Za-z0-9][A-Za-z0-9_./\-ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]*)/);r.project=p?p[1].replace(/[.,]+$/,''):'';
let rest=s.slice(p?p[0].length:0).replace(/^[\s,、]*(?:项目)?[\s,、]*/,'');const patient=rest.match(/^([\u4e00-\u9fff]{2,4}?)(?=\s|[,。]|[cC]\d|给药|用药|门诊|靶向|免疫|ADC|$)/);r.patient=patient?patient[1]:'';if(!r.patient){const n=rest.match(/^[\u4e00-\u9fff]{2,4}/);if(n){r.patient=n[0];r.issues.push('患者姓名按文本位置提取，请对照原文核实');}}
r.cycle=(rest.match(/C\d+(?:\s*D\d+)?/i)||[''])[0].replace(/\s/g,'').toUpperCase();
const crc=s.match(/CRC\s*:?\s*([\u4e00-\u9fff]+(?:[\/、][\u4e00-\u9fff]+)?)[\s,。]*(1\d{10})?/i);if(crc)r.crc=[crc[1],crc[2]].filter(Boolean).join(' / ');if(!crc&&/科助/.test(s))r.issues.push('原文联系人为科助，未自动认定为CRC');
const pi=s.match(/\bPI\s*:?\s*([\u4e00-\u9fff]{2,4}(?:[,、][\u4e00-\u9fff]{2,3})?)/i)||s.match(/PI\s*:?\s*([\u4e00-\u9fff]{2,4})/i);if(pi)r.pi=pi[1].replace(/[,、]?启动.*$/,'');
const labeled=s.match(/启动(?:日期|时间)?\s*:?\s*([^\n)）]+)/);if(labeled)r.start=dateFrom(labeled[1]);else {const dates=s.match(/20\d{2}[年.\/-]\d{1,2}[月.\/-]\d{1,2}日?/g);if(dates?.length){r.start=dateFrom(dates.at(-1));r.issues.push('启动日期来自未明确标注的日期，请核实');}}
if(!r.start)r.issues.push('启动日期缺失或不完整，请补齐具体年月日');r.date=meta.arrangementDate||'';
if(/不(?:用|给)药/.test(s)){r.date='';r.issues.push('原文标注不用药，用药日期留空；请按实际情况或必填规则处理');}
r.hospital=(s.match(/住院号\s*:?\s*([A-Za-z0-9-]+)/)||[])[1]||'';
const cn={一:'1',二:'2',两:'2',三:'3',四:'4',五:'5',六:'6',七:'7',八:'8',九:'9',十:'10'};
for(const [key,word] of [['blood','(?:采血|抽血)'],['vital','(?:生命体征)'],['ecg','(?:心电图)'],['prep','(?:配制|配置)']]){const m=s.match(new RegExp(word+'[^,。\\n]{0,6}?([0-9]+|[一二两三四五六七八九十])次'))||s.match(new RegExp('([0-9]+|[一二两三四五六七八九十])次'+word));if(m)r[key]=cn[m[1]]||m[1];}
if(!r.blood&&/(?:给药|用药)前后(?:采血|抽血)/.test(s)){r.blood='2';r.issues.push('采血次数预填2，需按实际执行确认');}
if(!r.blood&&/(?:给药|用药)前[^,。\n]{0,8}(?:采集|采血|抽血)/.test(s)){r.blood='1';r.issues.push('采血次数预填1；采血管数不等于次数，请核对');}
if(!r.vital&&/(?:给药|用药)前后[^,。\n]{0,4}生命体征/.test(s))r.vital='2';else if(!r.vital&&/(?:给药|用药)前[^,。\n]{0,5}生命体征/.test(s))r.vital='1';
if(/每\s*\d+\s*(?:min|分钟)/i.test(s)&&/生命体征/.test(s)){r.vital='';r.issues.push('按时间间隔测量生命体征，需补充实际总次数');}
const drugs=['伊立替康脂质体','帕博利珠单抗','培美曲塞','托泊替康','二甲双胍'];r.drug=drugs.filter(d=>s.includes(d)).join('+');if(r.drug)r.issues.push('药物名称按原文关键词提取，请核对是否完整及给药途径');
const structured=T.extract(original,template);
if(structured){
 for(const k of [...FIELDS,'start'].filter(k=>k!=='date'))r[k]=structured.values[k]??'';
 r.issues=structured.issues;r.parseMethod='template';
 if('infusion'in structured.values)r.infusion=structured.values.infusion;
 if(/不(?:用|给)药/.test(s))r.issues.push('原文标注不用药，用药日期留空，请核实');
}else{r.parseMethod='legacy';r.issues.push('未完全匹配分段模板，已使用兼容识别，请逐项核对');}
for(const k of [...FIELDS,'start'])if(r[k])r.provenance[k]='原文提取';if(r.date)r.provenance.date='安排日期预填';
const project=projects.find(x=>normalizeProject(x.project)===normalizeProject(r.project)||(x.aliases||[]).some(a=>normalizeProject(a)===normalizeProject(r.project)));if(project){r.project=project.project;for(const k of ['start','pi','crc','drug']){if(!r[k]&&project[k]){r[k]=project[k];r.provenance[k]='项目资料';}else if(r[k]&&project[k]&&r[k]!==project[k])r.issues.push(LABELS[k]+'与项目资料不同，请核实');}}
r.issues=[...new Set(r.issues)];return r;}
module.exports={FIELDS,LABELS,DEFAULTS,hash,normalizeProject,validDate,dateFrom,dateName,validate,duplicateKey,parse};
