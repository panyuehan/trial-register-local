const { FIELDS, parse, normalizeProject, hash } = require('./model.cjs');
const KEYS = [...FIELDS, 'start'];
const text = x => String(x ?? '').trim();
const sourceKeys = r => new Set([r.importKey, ...(r.importAliases || [])].filter(Boolean));
function basis(r) {
  if (r.sourceRecord) return r.sourceRecord;
  if (r.raw) return parse(r.raw, { arrangementDate: r.arrangementDate || '', sheet: r.sheet, cell: r.cell }, []);
  return r;
}
function samePerson(a, b) {
  if (a.hospital && b.hospital && text(a.hospital)!=='门诊' && text(b.hospital)!=='门诊') return text(a.hospital) === text(b.hospital);
  return !!text(a.patient) && text(a.patient) === text(b.patient);
}
function sameProject(a, b) { return !!text(a.project) && normalizeProject(a.project) === normalizeProject(b.project); }
function sameDay(a, b) { return !!text(a.arrangementDate) && a.arrangementDate === b.arrangementDate; }
function sameCycle(a, b) { return !!text(a.cycle) && text(a.cycle).toUpperCase() === text(b.cycle).toUpperCase(); }
function strong(a, b) {
  return sameProject(a, b) && samePerson(a, b) && sameDay(a, b) && sameCycle(a, b)
    && (!a.start || !b.start || a.start === b.start)
    && (!a.patient || !b.patient || a.patient === b.patient);
}
function possible(a, b) {
  const person = samePerson(a, b) || (!!a.patient && a.patient === b.patient);
  return sameProject(a, b) && person && (sameDay(a, b) || sameCycle(a, b));
}
function changes(old, incoming) {
  return [...KEYS, 'raw'].filter(k => text(old[k]) !== text(incoming[k]))
    .map(key => ({ key, before: text(old[key]), after: text(incoming[key]) }));
}
function candidates(incoming, existing) {
  const exact = existing.filter(old => sourceKeys(old).has(incoming.importKey));
  if (exact.length) return { exact: true, reason: '原导入来源一致', records: exact };
  const moved = existing.filter(old => old.raw && old.raw === incoming.raw && sameDay(old, incoming));
  if (moved.length) return { exact: true, reason: '原文和安排日期一致（位置可不同）', records: moved };
  const business = existing.filter(old => !(old.hospital && incoming.hospital && old.hospital !== incoming.hospital) && [old, basis(old)].some(b => strong(incoming, b)));
  if (business.length) return { exact: true, reason: '项目、患者、安排日期及周期匹配', records: business };
  const review = existing.filter(old => [old, basis(old)].some(b => possible(incoming, b)) || (
    old.sourceFile === incoming.sourceFile && old.sheet === incoming.sheet && old.cell === incoming.cell && sameDay(old, incoming)));
  return { exact: false, reason: review.length ? '信息变化或对应关系不确定，请选择' : '未找到对应记录', records: review };
}
function matches(records, existing, isPending) {
  const result = records.map(record => {
    const found = candidates(record, existing), target = found.records.length === 1 ? found.records[0] : null;
    return { id: record.id, record, reason: found.reason,
      kind: found.exact && target ? (isPending(target.id) ? 'locked' : target.written ? 'archived' : 'update') : found.records.length ? 'review' : 'new',
      targetId: found.exact && target ? target.id : null,
      candidates: found.records.map(old => ({ id: old.id, project: old.project, patient: old.patient, hospital: old.hospital,
        date: old.date, arrangementDate: old.arrangementDate, cycle: old.cycle, start: old.start, raw: old.raw,
        sourceFile: old.sourceFile, sheet: old.sheet, cell: old.cell, written: old.written || null,
        confirmed: !!old.confirmed, locked: isPending(old.id), changes: changes(old, record) })) };
  });
  // Two incoming rows may not silently update the same existing record. Also
  // make same-visit duplicates within the input explicit before adding rows.
  for (let i = 0; i < result.length; i++) for (let j = i + 1; j < result.length; j++) {
    const a = result[i], b = result[j];
    if ((a.targetId && a.targetId === b.targetId) || strong(a.record, b.record) ||
        (a.record.raw === b.record.raw && sameDay(a.record, b.record))) {
      for (const entry of [a, b]) {
        entry.kind = 'review'; entry.inBatchConflict = true;
        entry.reason = '本次安排表中有相似记录，请分别选择跳过、更新或独立新增';
      }
    }
  }
  for (const row of result) if (row.candidates.some(c => c.locked)) { row.kind='locked'; row.reason='存在待恢复的写入，先完成恢复后再导入'; }
  return result;
}
function revision(state) { return hash(JSON.stringify([state.records, state.projects, state.operations, state.trash || [], state.corrections || []])); }
function sourceRecord(record) { return Object.fromEntries([...KEYS, 'arrangementDate'].map(k => [k, record[k] || ''])); }
module.exports = { KEYS, changes, matches, revision, sourceRecord, sourceKeys, strong };
