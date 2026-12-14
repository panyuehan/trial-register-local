// Column order and wording are shared by the workbench and exported worksheet.
const titles = {
  project:'项目名称', patient:'患者姓名', pi:'PI', crc:'CRC姓名/电话', hospital:'住院号',
  date:'用药日期', cycle:'周期', blood:'采血', vital:'生命体征', ecg:'心电图', prep:'配制',
  drug:'药物名称', contract:'合同', start:'启动日期', write:'写入情况', state:'状态'
};
const secondary = new Set(['pi','crc','hospital','drug','contract']);
function listColumns(full, patientView) {
  return Object.keys(titles).filter(k => full || !secondary.has(k) || (k==='hospital' && patientView));
}
function writeLabel(r) {
  if (r.revisionDraft) return '待更新 Excel';
  return r.written ? '已写入' : '未写入';
}
module.exports={titles,listColumns,writeLabel};
