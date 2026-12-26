// Shared UI building blocks used by every page (design system: Tailwind + index.css tokens).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const statusColor = s => ({Submitted:'bg-blue-100 text-blue-800',New:'bg-red-100 text-red-900',Acknowledged:'bg-amber-100 text-amber-900',Responding:'bg-indigo-100 text-indigo-900','Under Review':'bg-sky-100 text-sky-900',Assigned:'bg-purple-100 text-purple-800','In Progress':'bg-amber-100 text-amber-900',Completed:'bg-green-100 text-green-800',Resolved:'bg-green-100 text-green-800',Closed:'bg-slate-200 text-slate-800',Rejected:'bg-red-100 text-red-900',Cancelled:'bg-slate-200 text-slate-700',Active:'bg-red-100 text-red-800',Booked:'bg-blue-100 text-blue-800',Accepted:'bg-purple-100 text-purple-800',Declined:'bg-red-100 text-red-900',Reassigned:'bg-slate-200 text-slate-700',Pending:'bg-amber-100 text-amber-900',unread:'bg-amber-100 text-amber-900',read:'bg-slate-200 text-slate-700',delivered:'bg-emerald-100 text-emerald-900',accepted_by_provider:'bg-sky-100 text-sky-900',failed:'bg-red-100 text-red-900',skipped:'bg-slate-200 text-slate-700',queued:'bg-blue-100 text-blue-800',emergency:'bg-red-100 text-red-900',urgent:'bg-red-100 text-red-900',active:'bg-green-100 text-green-800',inactive:'bg-slate-200 text-slate-700',pending_approval:'bg-amber-100 text-amber-900',available:'bg-green-100 text-green-800',busy:'bg-amber-100 text-amber-900',offline:'bg-slate-200 text-slate-700'}[s] || 'bg-primarylight text-primarydark');
export const Badge=({children})=><span className={`badge ${statusColor(children)}`}>{children}</span>;
// `textarea` and `options` only choose which control to render; they are not passed to the DOM element.
export const Field=({label,textarea,options,...p})=><label className="block"><span className="label">{label}</span>{options?<select className="input" {...p}>{options.map(o=><option key={o.value??o} value={o.value??o}>{o.label??o}</option>)}</select>:textarea?<textarea className="input" rows="3" {...p}/>:<input className="input" {...p}/>}</label>;
export function useData(path, deps=[]){ const [data,setData]=useState(null); const [error,setError]=useState(''); const [tick,setTick]=useState(0);
  useEffect(()=>{ if(!path){ setData(null); setError(''); return; } let live=true; setError(''); api(path).then(d=>{if(live)setData(d);}).catch(e=>{if(live)setError(e.message);}); return()=>{live=false;}; },[path,tick,...deps]);
  // refresh(): fetch again and resolve with the new data (rejects on failure WITHOUT clearing what is shown).
  const refresh=async()=>{ if(!path) return null; const d=await api(path); setData(d); setError(''); return d; };
  return {data,error,loading:!!path&&!data&&!error,reload:()=>setTick(t=>t+1),refresh}; }
export const LoadState=({error})=>error?<div className="card text-center text-red-700 font-bold py-8" role="alert">{error}</div>:<div className="card text-center text-slate-500 py-10" aria-busy="true">Loading…</div>;
export const Empty=({text='No records yet.'})=><div className="card text-center text-slate-500 py-10">{text}</div>;
export function Stat({label,value,icon}){return <div className="card"><div className="text-3xl">{icon}</div><div className="text-3xl font-black mt-1">{value??'—'}</div><div className="text-slate-500 font-semibold">{label}</div></div>;}

// ---------- Added for the admin area ----------
// Loading placeholder that keeps the layout stable while data loads.
export const Skeleton=({className=''})=><div className={`animate-pulse rounded-xl bg-slate-200 ${className}`} aria-hidden="true"/>;
export const SkeletonRows=({rows=5})=><div className="space-y-3" aria-busy="true" aria-label="Loading">{[...Array(rows)].map((_,i)=><Skeleton key={i} className="h-12"/>)}</div>;
export const ErrorState=({error,onRetry})=><div className="card text-center py-8" role="alert"><p className="text-red-700 font-bold">{error}</p>{onRetry&&<button className="btn-light btn-small mt-3" onClick={onRetry}>Try again</button>}</div>;

// Accessible modal dialog: focus moves into it, Tab stays inside, Escape closes, focus returns.
export function Modal({title,onClose,children,footer,wide=false}){
  const ref=useRef(null);
  useEffect(()=>{
    const prev=document.activeElement;
    const el=ref.current; const focusables=()=>[...el.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(x=>!x.disabled);
    (el.querySelector('[data-autofocus]')||focusables()[0]||el).focus();
    // Only the topmost dialog reacts (a confirm dialog can open on top of another dialog).
    const onKey=e=>{ const all=document.querySelectorAll('[role=dialog]'); if(all[all.length-1]!==el) return; if(e.key==='Escape'){ e.preventDefault(); onClose(); } if(e.key==='Tab'){ const f=focusables(); if(!f.length)return; const first=f[0], last=f[f.length-1]; if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();} else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();} } };
    document.addEventListener('keydown',onKey); document.body.style.overflow='hidden';
    return()=>{ document.removeEventListener('keydown',onKey); document.body.style.overflow=''; prev?.focus?.(); };
  },[]);
  return <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4" onMouseDown={e=>{ if(e.target===e.currentTarget) onClose(); }}>
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="modal-title" tabIndex={-1} className={`bg-white w-full ${wide?'sm:max-w-3xl':'sm:max-w-lg'} max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl shadow-2xl outline-none`}>
      <div className="flex items-center justify-between gap-4 border-b px-5 py-4 sticky top-0 bg-white z-10"><h2 id="modal-title" className="text-xl font-black">{title}</h2>
        <button className="rounded-xl px-3 text-2xl leading-none text-slate-500 hover:bg-slate-100" style={{minHeight:44,minWidth:44}} onClick={onClose} aria-label="Close dialog">×</button></div>
      <div className="p-5">{children}</div>
      {footer&&<div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t px-5 py-4">{footer}</div>}
    </div></div>;
}
// Confirmation for sensitive actions. `danger` styles the confirm button red.
export function ConfirmDialog({title,message,confirmLabel='Confirm',danger=false,busy=false,onConfirm,onCancel}){
  return <Modal title={title} onClose={onCancel} footer={<>
    <button className="btn-light btn-small" onClick={onCancel} data-autofocus>Cancel</button>
    <button className={`${danger?'btn-danger':'btn-primary'} btn-small`} disabled={busy} onClick={onConfirm}>{busy?'Working…':confirmLabel}</button></>}>
    <div className="text-lg">{message}</div></Modal>;
}

// Toast messages, announced to screen readers.
export function useToast(){
  const [toast,setToast]=useState(null);
  const show=useCallback((text,type='success')=>{ setToast({text,type,id:Date.now()}); },[]);
  useEffect(()=>{ if(!toast)return; const t=setTimeout(()=>setToast(null),5000); return()=>clearTimeout(t); },[toast]);
  const node=<div aria-live="polite" role="status" className="fixed bottom-24 lg:bottom-6 right-4 left-4 sm:left-auto z-[60] flex justify-end pointer-events-none">
    {toast&&<div className={`pointer-events-auto max-w-md rounded-xl px-5 py-4 font-bold shadow-xl text-white ${toast.type==='error'?'bg-danger':'bg-primarydark'}`}>
      {toast.type==='error'?'⚠ ':'✓ '}{toast.text}<button className="ml-4 underline" onClick={()=>setToast(null)}>Dismiss</button></div>}</div>;
  return [node,show];
}

export function Pagination({page,pages,total,onPage,label='items'}){
  if(!total) return null;
  return <nav className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4" aria-label="Pagination">
    <span className="text-slate-600">{total} {label} · page {page} of {pages}</span>
    <div className="flex gap-2"><button className="btn-light btn-small" disabled={page<=1} onClick={()=>onPage(page-1)}>← Previous</button>
      <button className="btn-light btn-small" disabled={page>=pages} onClick={()=>onPage(page+1)}>Next →</button></div></nav>;
}
export const fmtDate=d=>d?new Date(d).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):'—';
// Date + time as "26 Dec 2026, 9:04 PM": 12-hour clock with AM/PM, in the user's own computer time zone
// (no timeZone option, so the browser's local zone is used). en-US only supplies the month name and AM/PM.
export const fmtDateTime=d=>{ if(!d) return '—'; const x=d instanceof Date?d:new Date(d); if(Number.isNaN(x.getTime())) return '—';
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(x).map(o=>[o.type,o.value]));
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${String(p.dayPeriod||'').toUpperCase()}`; };
export function timeAgo(d){ if(!d) return 'Never'; const s=(Date.now()-new Date(d))/1000; if(s<60)return 'Just now'; if(s<3600)return `${Math.floor(s/60)} min ago`; if(s<86400)return `${Math.floor(s/3600)} h ago`; if(s<86400*30)return `${Math.floor(s/86400)} d ago`; return fmtDate(d); }
