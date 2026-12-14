const types={arrangementDate:'安排日期',date:'用药日期',start:'项目启动日期',written:'写入日期'};
function validDay(text){
  if(typeof text!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(text))return false;
  const date=new Date(text+'T00:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===text;
}
function writtenDay(r){
  const stamp=r.written?.time;
  if(validDay(stamp))return stamp;
  if(!stamp)return '';
  const d=new Date(stamp);
  if(!Number.isFinite(d.getTime()))return '';
  return [String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function matchesDates(record,rules){
  return rules.every(({type,from,to})=>{
    if(!from&&!to)return true;
    const day=type==='written'?writtenDay(record):record[type];
    return validDay(day)&&(!from||day>=from)&&(!to||day<=to);
  });
}
module.exports={types,matchesDates,validDay};
