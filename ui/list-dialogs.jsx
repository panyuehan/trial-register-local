import React,{useState} from 'react';
import {types,matchesDates,validDay} from './date-ranges.cjs';
import {titles,listColumns} from '../src/list-fields.cjs';

export function DateRanges({applied,baseRows,apply,cancel}) {
  const [draft,setDraft]=useState(()=>applied.length?applied.map(r=>({...r})):[{type:'arrangementDate',from:'',to:''}]);
  const available=Object.keys(types).filter(type=>!draft.some(rule=>rule.type===type));
  const bad=draft.some(r=>(r.from&&!validDay(r.from))||(r.to&&!validDay(r.to))||(r.from&&r.to&&r.from>r.to));
  function change(index,key,value){setDraft(draft.map((r,i)=>i===index?{...r,[key]:value}:r));}
  return <form onSubmit={e=>{e.preventDefault();if(!bad)apply(draft.filter(r=>r.from||r.to));}}>
    {draft.map((r,i)=><div className="range-rule" key={i}>
      <label>日期类型<select value={r.type} onChange={e=>change(i,'type',e.target.value)}>{Object.entries(types).map(([key,label])=><option key={key} value={key} disabled={key!==r.type&&!available.includes(key)}>{label}</option>)}</select></label>
      <label>开始日期<input type="date" value={r.from} onChange={e=>change(i,'from',e.target.value)}/></label>
      <span>至</span><label>结束日期<input type="date" value={r.to} onChange={e=>change(i,'to',e.target.value)}/></label>
      <button type="button" className="link" aria-label={'移除'+types[r.type]+'条件'} onClick={()=>setDraft(draft.filter((_,j)=>i!==j))}>移除</button>
    </div>)}
    <button className="link" type="button" disabled={!available.length} onClick={()=>setDraft([...draft,{type:available[0],from:'',to:''}])}>＋ 添加日期类型</button>
    <p className="muted">区间包含首尾两天，可只填一端。选择多种日期时，安排须同时符合各项条件。写入日期按最近一次成功写入的本机日期计算。</p>
    <p role="status" className={'notice'+(bad?' warn':'')}>{bad?'请核对日期，开始日期不能晚于结束日期。':'按当前条件将显示 '+baseRows.filter(r=>matchesDates(r,draft)).length+' 条安排'}</p>
    <div className="actions range-actions"><button type="button" className="link" onClick={()=>setDraft([])}>清空日期条件</button><button type="button" className="btn" onClick={cancel}>取消</button><button type="submit" className="btn primary" disabled={bad}>应用筛选</button></div>
  </form>;
}

export function ExportList({count,full,patientView,onSave,close,busy,error}) {
  const [all,setAll]=useState(false);
  const columns=listColumns(full||all,patientView);
  return <><p><strong>{count} 条安排 · {columns.length} 个字段</strong></p>
    <p className="muted">每条安排占一行，包括当前筛选下已收起的明细。</p>
    <div className="export-choices">{[[false,'按当前列表字段导出'],[true,'导出全部列表字段']].map(([value,label])=><label key={label}><input type="radio" name="export-columns" checked={all===value} onChange={()=>setAll(value)}/> {label}</label>)}</div>
    <div className="template-tokens">{columns.map(k=><code key={k}>{titles[k]}</code>)}</div>
    {error&&<p className="notice error" role="alert">{error}</p>}
    <div className="actions right margin-top"><button className="btn" disabled={busy} onClick={close}>取消</button><button className="btn primary" disabled={busy||!count} onClick={()=>onSave(all)}>保存 Excel</button></div></>;
}
