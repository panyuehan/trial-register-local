import React from 'react';
export const views=[['flat','平铺'],['project','按项目'],['patient','项目 › 患者']];
export function ViewPicker({view,onChange}){
 return <div className="view-picker" role="group" aria-label="列表视图"><span>列表视图</span><div>{views.map(([id,title])=><button type="button" key={id} aria-pressed={view===id} onClick={()=>onChange(id)}>{title}</button>)}</div></div>;
}
export function GroupView({groups,nested,scope,opened,setOpened,renderTable,selected,removable}){
 const projectKey=g=>JSON.stringify([g.key]);
 const keys=groups.flatMap(g=>[projectKey(g),...(nested?g.patients.map(p=>p.key):[])]);
 const expanded=keys.length>0&&keys.every(k=>opened.has(k));
 function toggle(key){setOpened(prev=>{const next=new Set(prev);if(next.has(key))next.delete(key);else next.add(key);return next})}
 function selectedNote(items){
  const count=items.filter(r=>selected.has(r.id)&&removable(r)).length;
  return count>0&&<small> · 已选 {count}</small>;
 }
 return <section className="project-tree"><div className="tree-summary"><strong>{scope}</strong> · {groups.filter(g=>g.key).length} 个项目 · {groups.reduce((n,g)=>n+g.count,0)} 位患者（项目内按姓名） · {groups.reduce((n,g)=>n+g.items.length,0)} 条安排 <button className="link" disabled={!keys.length} onClick={()=>setOpened(expanded?new Set():new Set(keys))}>{expanded?'收起全部':'展开全部'}</button></div>
 {groups.map(g=><div key={g.key}><button type="button" className="project-grid project-toggle" aria-expanded={opened.has(projectKey(g))} onClick={()=>toggle(projectKey(g))}><strong>{opened.has(projectKey(g))?'▾':'▸'}　{g.label}</strong><span>{g.count} 人{g.unknown>0&&<small> · {g.unknown} 条姓名待补充</small>}</span><span>{g.items.length} 条安排{selectedNote(g.items)}</span></button>
 {opened.has(projectKey(g))&&(nested?g.patients.map(p=><div key={p.key}><button type="button" className="patient-toggle" aria-expanded={opened.has(p.key)} onClick={()=>toggle(p.key)}><b>{opened.has(p.key)?'▾':'▸'}　{p.name||'姓名待补充'}</b>{p.hospitalCount>1&&<small>{p.hospitalCount} 个住院号</small>}<span>{p.first}{p.first!==p.last&&' 至 '+p.last}　·　{p.items.length} 条安排{selectedNote(p.items)}</span></button>{opened.has(p.key)&&renderTable(p.items,'patient')}</div>):renderTable(g.items,'project'))}</div>)}</section>;
}
