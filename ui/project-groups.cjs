const clean = value => String(value ?? '').normalize('NFKC').trim();
function groupsFor(rows) {
  const projects = new Map();
  for (const row of rows) {
    const label=clean(row.project);
    const key=label.replace(/[－–—‐‑]/g,'-').toUpperCase();
    if (!projects.has(key)) projects.set(key,{key,label:label||'项目待补充',items:[],names:new Map()});
    const group=projects.get(key);
    group.items.push(row);
    const name=String(row.patient??'').trim();
    if (!group.names.has(name)) group.names.set(name,[]);
    group.names.get(name).push(row);
  }
  return [...projects.values()].map(({names,...group})=>{
    const patients=[...names].map(([name,items])=>{
      const dates=items.map(r=>r.date).filter(Boolean).sort();
      const hospitals=new Set(items.map(r=>clean(r.hospital)).filter(s=>s && s!=='门诊'));
      return {name,items,key:JSON.stringify([group.key,name]),hospitalCount:hospitals.size,
        first:dates[0],last:dates.at(-1)};
    });
    return {...group,patients,count:patients.filter(p=>p.name).length,unknown:names.get('')?.length||0};
  });
}
module.exports={groupsFor};
