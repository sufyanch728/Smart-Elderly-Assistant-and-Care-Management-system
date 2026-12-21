// Admin area: dashboard, user management and audit log. Every number comes from the API;
// every permission is enforced by the backend (the UI only hides controls a role cannot use).
import React, { useEffect, useState } from 'react';
import { api, post, patch } from './api.js';
import { Badge, Field, useData, Skeleton, SkeletonRows, ErrorState, Modal, ConfirmDialog, useToast, Pagination, fmtDate, fmtDateTime, timeAgo } from './ui.jsx';

const ROLES=['admin','coordinator','caregiver','family','elderly'];
const ROLE_LABEL={admin:'Admin',coordinator:'Coordinator',caregiver:'Caregiver',family:'Family',elderly:'Elderly'};
const STATUS_LABEL={active:'Active',inactive:'Suspended',pending_approval:'Pending approval'};
const ACTION_LABEL={login:'Logged in',logout:'Logged out',register:'Registered',admin_bootstrap:'Created first admin',user_create:'Created user',user_update:'Edited user',role_change:'Changed role',account_activate:'Activated account',account_suspend:'Suspended account',authorization_denied:'Access denied',issue_reset_code:'Issued reset code',reset_password:'Reset password',settings_change:'Changed settings',user_management:'Updated user'};
const actionLabel=a=>ACTION_LABEL[a]||String(a||'').replaceAll('_',' ');
function detailsText(d){ try{ const o=JSON.parse(d); if(o&&typeof o==='object') return Object.entries(o).map(([k,v])=>`${k.replaceAll('_',' ')}: ${v}`).join(' · '); }catch{} return d||''; }
const RoleBadge=({role})=><span className="badge bg-primarylight text-primarydark">{ROLE_LABEL[role]||role}</span>;
const StatusBadge=({status})=><span className={`badge ${status==='active'?'bg-green-100 text-green-800':status==='inactive'?'bg-slate-200 text-slate-800':'bg-amber-100 text-amber-900'}`}>{status==='active'?'● ':status==='inactive'?'■ ':'◆ '}{STATUS_LABEL[status]||status}</span>;

// ---------- Charts (single series, one hue; values in text colour; hover/focus tooltip; table view) ----------
function ChartTable({rows,cols}){ return <details className="mt-3"><summary className="cursor-pointer font-bold text-primary">View as table</summary>
  <table className="w-full text-left mt-2"><thead><tr className="border-b">{cols.map(c=><th key={c} className="py-1">{c}</th>)}</tr></thead>
  <tbody>{rows.map((r,i)=><tr key={i} className="border-b last:border-0">{r.map((c,j)=><td key={j} className="py-1">{c}</td>)}</tr>)}</tbody></table></details>; }
function Tip({children}){ return <span role="tooltip" className="pointer-events-none absolute z-20 -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1 text-sm font-bold text-white opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition">{children}</span>; }
function HBarChart({data,unit}){
  const max=Math.max(1,...data.map(d=>d.value));
  return <div><ul className="space-y-3">{data.map(d=><li key={d.label} className="grid grid-cols-[7.5rem_1fr] items-center gap-3">
    <span className="font-semibold text-slate-700 truncate">{d.label}</span>
    <div className="flex items-center gap-2"><div className="relative flex-1 h-6 bg-slate-100 rounded-r-[4px]">
      <div tabIndex={0} aria-label={`${d.label}: ${d.value} ${unit}`} className="group absolute inset-y-0 left-0 rounded-r-[4px] bg-primary outline-none focus:ring-2 focus:ring-primary/40" style={{width:`${d.value?Math.max(2,d.value/max*100):0}%`}}><Tip>{d.label}: {d.value} {unit}</Tip></div></div>
      <span className="w-10 text-right font-black tabular-nums text-slate-800">{d.value}</span></div></li>)}</ul>
    <ChartTable cols={['Category',`Count (${unit})`]} rows={data.map(d=>[d.label,d.value])}/></div>;
}
function ColumnChart({data}){
  const max=Math.max(1,...data.map(d=>d.count)); const total=data.reduce((s,d)=>s+d.count,0);
  const lab=d=>new Date(d+'T00:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
  return <div><div className="flex items-stretch gap-2"><div className="flex flex-col justify-between text-xs text-slate-500 tabular-nums py-0.5"><span>{max}</span><span>0</span></div>
    <div className="flex-1"><div className="flex items-end gap-[2px] h-40 border-b border-slate-300">{data.map(d=><div key={d.date} className="relative flex-1 h-full flex items-end">
      <div tabIndex={0} aria-label={`${lab(d.date)}: ${d.count} registrations`} className="group relative w-full rounded-t-[4px] bg-primary outline-none focus:ring-2 focus:ring-primary/40" style={{height:`${d.count/max*100}%`,minHeight:d.count?4:0}}><Tip>{lab(d.date)}: {d.count}</Tip></div></div>)}</div>
    <div className="flex justify-between text-xs text-slate-500 mt-1"><span>{lab(data[0].date)}</span><span>{lab(data[data.length-1].date)}</span></div></div></div>
    <p className="text-sm text-slate-500 mt-2">{total} registration{total===1?'':'s'} in the last 14 days</p>
    <ChartTable cols={['Date','Registrations']} rows={data.map(d=>[lab(d.date),d.count])}/></div>;
}

// ---------- Admin dashboard ----------
function Kpi({icon,label,value,tone,onClick}){
  const alert=tone==='danger'&&value>0;
  const C=onClick?'button':'div';
  return <C onClick={onClick} className={`card text-left w-full ${onClick?'hover:border-primary focus:outline-none focus:ring-2 focus:ring-primary/40':''} ${alert?'border-danger/40 bg-red-50':''}`}>
    <div className="text-2xl" aria-hidden="true">{icon}</div><div className={`text-3xl font-black mt-1 tabular-nums ${alert?'text-red-800':''}`}>{value}</div>
    <div className="text-slate-600 font-semibold">{label}{alert&&<span className="block text-sm text-red-800">Needs attention</span>}</div></C>;
}
export function AdminDashboard({user,go}){
  const {data,error,reload}=useData('/api/reports/admin-dashboard');
  const d=data?.dashboard;
  if(error) return <div className="space-y-5"><h2 className="text-3xl font-black">Admin dashboard</h2><ErrorState error={error} onRetry={reload}/></div>;
  if(!d) return <div className="space-y-5" aria-busy="true"><h2 className="text-3xl font-black">Admin dashboard</h2>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">{[...Array(8)].map((_,i)=><Skeleton key={i} className="h-32"/>)}</div>
    <div className="grid lg:grid-cols-2 gap-5"><Skeleton className="h-72"/><Skeleton className="h-72"/></div></div>;
  return <div className="space-y-5">
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3"><div><h2 className="text-3xl font-black">Admin dashboard</h2>
      <p className="text-slate-500">Welcome, {user.name}. Live figures · updated {fmtDateTime(d.generated_at)}</p></div>
      <button className="btn-light btn-small" onClick={reload}>↻ Refresh</button></div>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      <Kpi icon="👥" label="Registered users" value={d.users.total} onClick={()=>go('users')}/>
      <Kpi icon="🧓" label="Elderly profiles" value={d.elderly_profiles}/>
      <Kpi icon="🩺" label="Caregivers" value={d.caregivers.total}/>
      <Kpi icon="👪" label="Family members" value={d.users.by_role.family}/>
      <Kpi icon="🗂️" label="Coordinators" value={d.users.by_role.coordinator}/>
      <Kpi icon="📥" label="Pending requests" value={d.requests.pending} onClick={()=>go('requests')}/>
      <Kpi icon="🔄" label="Active requests" value={d.requests.active} onClick={()=>go('requests')}/>
      <Kpi icon="🚨" label="Active emergencies" value={d.emergencies.active} tone="danger" onClick={()=>go('emergency')}/>
    </div>
    {(d.caregivers.pending_approval>0||d.users.by_status.pending_approval>0)&&<div className="card border-amber-300 bg-amber-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="status">
      <span className="font-bold">◆ {d.users.by_status.pending_approval} account(s) waiting for approval</span><button className="btn-light btn-small" onClick={()=>go('users')}>Review in Users</button></div>}
    <div className="grid lg:grid-cols-2 gap-5">
      <section className="card"><h3 className="text-xl font-black mb-4">Users by role</h3>
        {d.users.total?<HBarChart unit="users" data={ROLES.map(r=>({label:ROLE_LABEL[r],value:d.users.by_role[r]||0}))}/>:<p className="text-slate-500">No users yet.</p>}</section>
      <section className="card"><h3 className="text-xl font-black mb-4">Assistance requests by status</h3>
        {d.requests.total?<HBarChart unit="requests" data={Object.entries(d.requests.by_status).map(([k,v])=>({label:k,value:v}))}/>:<p className="text-slate-500">No assistance requests yet.</p>}</section>
      <section className="card"><h3 className="text-xl font-black mb-4">New registrations</h3><ColumnChart data={d.registrations_by_day}/></section>
      <section className="card"><div className="flex justify-between items-center mb-3"><h3 className="text-xl font-black">Emergency overview</h3><button className="font-bold text-primary" onClick={()=>go('emergency')}>Open →</button></div>
        <div className="grid grid-cols-3 gap-3 mb-4 text-center">{[['Active now',d.emergencies.active],['Last 7 days',d.emergencies.last_7_days],['All time',d.emergencies.total]].map(([l,v])=><div key={l} className="rounded-xl bg-slate-50 p-3"><div className="text-2xl font-black tabular-nums">{v}</div><div className="text-sm text-slate-600">{l}</div></div>)}</div>
        {d.emergencies.recent_active.length?<ul className="divide-y">{d.emergencies.recent_active.map(a=><li key={a.id} className="py-2 flex justify-between gap-3"><div><b>🚨 {a.alert_type} — {a.elderly_name||'Unknown'}</b><div className="text-slate-500 text-sm">{a.description}</div></div><span className="text-sm text-slate-500 whitespace-nowrap">{timeAgo(a.created_at)}</span></li>)}</ul>
          :<p className="text-green-800 font-semibold">✓ No active emergencies.</p>}</section>
      <section className="card"><div className="flex justify-between items-center mb-3"><h3 className="text-xl font-black">Recent registrations</h3><button className="font-bold text-primary" onClick={()=>go('users')}>All users →</button></div>
        {d.recent_registrations.length?<ul className="divide-y">{d.recent_registrations.map(u=><li key={u.id} className="py-2 flex justify-between items-center gap-3"><div className="min-w-0"><b className="block truncate">{u.name}</b><span className="text-sm text-slate-500 truncate block">{u.email}</span></div>
          <div className="text-right shrink-0"><RoleBadge role={u.role}/><div className="text-sm text-slate-500 mt-1">{fmtDate(u.created_at)}</div></div></li>)}</ul>:<p className="text-slate-500">No registrations yet.</p>}</section>
      <section className="card"><div className="flex justify-between items-center mb-3"><h3 className="text-xl font-black">Recent system activity</h3><button className="font-bold text-primary" onClick={()=>go('audit')}>Audit log →</button></div>
        {d.recent_activity.length?<ul className="divide-y">{d.recent_activity.map(a=><li key={a.id} className="py-2 flex justify-between gap-3"><div className="min-w-0"><b>{a.actor_name}</b> <span className="text-slate-700">{actionLabel(a.action).toLowerCase()}</span><div className="text-sm text-slate-500 truncate">{detailsText(a.details)}</div></div><span className="text-sm text-slate-500 whitespace-nowrap">{timeAgo(a.created_at)}</span></li>)}</ul>:<p className="text-slate-500">No activity recorded yet.</p>}</section>
    </div></div>;
}

// ---------- User management ----------
function useDebounced(v,ms=300){ const [d,setD]=useState(v); useEffect(()=>{ const t=setTimeout(()=>setD(v),ms); return()=>clearTimeout(t); },[v,ms]); return d; }
export function UserManagement({user}){
  const isAdmin=user.role==='admin';
  const [q,setQ]=useState(''); const [role,setRole]=useState(''); const [status,setStatus]=useState(''); const [page,setPage]=useState(1);
  const dq=useDebounced(q);
  useEffect(()=>setPage(1),[dq,role,status]);
  const qs=new URLSearchParams({page:String(page),page_size:'10',...(dq?{q:dq}:{}),...(role?{role}:{}),...(status?{status}:{})}).toString();
  const {data,error,reload}=useData(`/api/auth/users?${qs}`);
  const [selected,setSelected]=useState(null); const [creating,setCreating]=useState(false);
  const [toastNode,toast]=useToast();
  const filtered=q||role||status;
  return <div className="space-y-5">{toastNode}
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3"><div><h2 className="text-3xl font-black">Users</h2>
      <p className="text-slate-500">{isAdmin?'Manage accounts, roles and access.':'Read-only view. Only administrators can change accounts.'}</p></div>
      {isAdmin&&<button className="btn-primary" onClick={()=>setCreating(true)}>+ Add user</button>}</div>
    <section className="card grid gap-3 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end" aria-label="Search and filters">
      <label className="block"><span className="label">Search</span><input className="input" type="search" placeholder="Name or email" value={q} onChange={e=>setQ(e.target.value)}/></label>
      <Field label="Role" options={[{value:'',label:'All roles'},...ROLES.map(r=>({value:r,label:ROLE_LABEL[r]}))]} value={role} onChange={e=>setRole(e.target.value)}/>
      <Field label="Status" options={[{value:'',label:'All statuses'},{value:'active',label:'Active'},{value:'inactive',label:'Suspended'},{value:'pending_approval',label:'Pending approval'}]} value={status} onChange={e=>setStatus(e.target.value)}/>
      <button className="btn-light" disabled={!filtered} onClick={()=>{setQ('');setRole('');setStatus('');}}>Clear</button></section>
    <section className="card">
      {error?<ErrorState error={error} onRetry={reload}/>:!data?<SkeletonRows rows={6}/>:!data.users.length?<div className="text-center py-10 text-slate-500">{filtered?'No users match these filters.':'No users yet.'}</div>:<>
        <div className="hidden md:block overflow-x-auto"><table className="w-full text-left">
          <thead><tr className="border-b text-slate-600"><th className="py-3 pr-3">User</th><th className="pr-3">Role</th><th className="pr-3">Status</th><th className="pr-3">Registered</th><th className="pr-3">Last activity</th><th className="text-right">Details</th></tr></thead>
          <tbody>{data.users.map(u=><tr key={u.id} className="border-b last:border-0 hover:bg-slate-50">
            <td className="py-3 pr-3"><b>{u.name}</b>{u.id===user.id&&<span className="text-sm text-slate-500"> (you)</span>}<div className="text-sm text-slate-500">{u.email}</div></td>
            <td className="pr-3"><RoleBadge role={u.role}/></td><td className="pr-3"><StatusBadge status={u.status}/></td>
            <td className="pr-3 whitespace-nowrap">{fmtDate(u.created_at)}</td><td className="pr-3 whitespace-nowrap" title={fmtDateTime(u.last_activity_at)}>{timeAgo(u.last_activity_at)}</td>
            <td className="text-right"><button className="btn-light btn-small" onClick={()=>setSelected(u.id)} aria-label={`View ${u.name}`}>View</button></td></tr>)}</tbody></table></div>
        <ul className="md:hidden divide-y">{data.users.map(u=><li key={u.id}><button className="w-full text-left py-3 flex justify-between items-center gap-3" onClick={()=>setSelected(u.id)}>
          <div className="min-w-0"><b className="block truncate">{u.name}</b><span className="text-sm text-slate-500 block truncate">{u.email}</span><span className="text-sm text-slate-500">Joined {fmtDate(u.created_at)} · {timeAgo(u.last_activity_at)}</span></div>
          <div className="flex flex-col items-end gap-1 shrink-0"><RoleBadge role={u.role}/><StatusBadge status={u.status}/></div></button></li>)}</ul>
        <Pagination page={data.page} pages={data.pages} total={data.total} label="users" onPage={setPage}/></>}
    </section>
    {selected&&<UserDetail id={selected} me={user} onClose={()=>setSelected(null)} onChanged={(msg)=>{reload();toast(msg);}} toast={toast}/>}
    {creating&&<CreateUser onClose={()=>setCreating(false)} onCreated={()=>{reload();}} toast={toast}/>}
  </div>;
}

function UserDetail({id,me,onClose,onChanged,toast}){
  const {data,error,reload}=useData(`/api/auth/users/${id}`);
  const isAdmin=me.role==='admin', self=id===me.id;
  const [form,setForm]=useState(null); const [newRole,setNewRole]=useState('');
  const [confirm,setConfirm]=useState(null); const [busy,setBusy]=useState(false); const [code,setCode]=useState(null);
  const u=data?.user;
  useEffect(()=>{ if(u){ setForm({name:u.name||'',email:u.email||'',phone:u.phone||''}); setNewRole(u.role); } },[u?.id,u?.updated_at]);
  async function run(fn,okMsg){ setBusy(true); try{ const r=await fn(); setConfirm(null); reload(); if(okMsg) onChanged(okMsg); return r; }catch(e){ setConfirm(null); toast(e.message,'error'); }finally{ setBusy(false); } }
  const dirty=form&&u&&(form.name!==u.name||form.email!==u.email||form.phone!==(u.phone||''));
  return <Modal wide title={u?u.name:'User details'} onClose={onClose}>
    {error?<ErrorState error={error} onRetry={reload}/>:!u||!form?<SkeletonRows rows={4}/>:<div className="space-y-6">
      <div className="flex flex-wrap gap-2"><RoleBadge role={u.role}/><StatusBadge status={u.status}/>{self&&<span className="badge bg-slate-100 text-slate-700">This is you</span>}</div>
      <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2">{[['Email',u.email],['Phone',u.phone||'—'],['Registered',fmtDateTime(u.created_at)],['Last login',u.last_login_at?fmtDateTime(u.last_login_at):'Never'],['Last activity',u.last_activity_at?fmtDateTime(u.last_activity_at):'None recorded']].map(([k,v])=><div key={k}><dt className="text-sm text-slate-500">{k}</dt><dd className="font-semibold break-all">{v}</dd></div>)}</dl>
      {data.caregiver&&<div className="rounded-xl bg-slate-50 p-4"><b>Caregiver profile</b><p>{data.caregiver.specialization} · <Badge>{data.caregiver.availability}</Badge> <Badge>{data.caregiver.status}</Badge></p></div>}
      {data.elderly_profile&&<div className="rounded-xl bg-slate-50 p-4"><b>Elderly profile</b><p>{data.elderly_profile.address||'No address'}{data.elderly_profile.blood_group?` · Blood group ${data.elderly_profile.blood_group}`:''}</p></div>}
      {u.role==='family'&&<div className="rounded-xl bg-slate-50 p-4"><b>Linked elderly profiles</b>{data.family_links.length?<ul className="mt-1">{data.family_links.map(l=><li key={l.id}>{l.elderly_name||'Unknown'} — {l.relationship}{l.is_emergency_contact==='true'?' · emergency contact':''}</li>)}</ul>:<p className="text-slate-500">Not linked to any elderly profile yet. The elderly person or a coordinator links family from Profile &amp; Contacts.</p>}</div>}

      {isAdmin&&<section className="space-y-3"><h3 className="text-lg font-black">Edit details</h3>
        <div className="grid sm:grid-cols-3 gap-3"><Field label="Full name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/>
          <Field label="Email" type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/>
          <Field label="Phone" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/></div>
        {form.email!==u.email&&<p className="text-sm text-amber-900">Changing the email signs this user out of all sessions.</p>}
        <button className="btn-primary btn-small" disabled={!dirty||busy} onClick={()=>run(()=>patch(`/api/auth/users/${u.id}`,form),'User details saved.')}>Save changes</button></section>}

      {isAdmin&&<section className="space-y-3"><h3 className="text-lg font-black">Role and access</h3>
        {self?<p className="text-slate-600">You cannot change your own role or suspend your own account. Another administrator must do this.</p>:<>
        <div className="flex flex-col sm:flex-row gap-3 sm:items-end"><div className="flex-1"><Field label="Role" options={ROLES.map(r=>({value:r,label:ROLE_LABEL[r]}))} value={newRole} onChange={e=>setNewRole(e.target.value)}/></div>
          <button className="btn-light" disabled={newRole===u.role||busy} onClick={()=>setConfirm({title:'Change role?',message:<>Change <b>{u.name}</b> from <b>{ROLE_LABEL[u.role]}</b> to <b>{ROLE_LABEL[newRole]}</b>? {['admin','coordinator'].includes(newRole)&&<span className="block mt-2 text-amber-900">This grants access to sensitive data for all elderly people.</span>}<span className="block mt-2 text-slate-600">They will be signed out and must log in again.</span></>,label:'Change role',danger:newRole==='admin',fn:()=>patch(`/api/auth/users/${u.id}`,{role:newRole}),ok:`Role changed to ${ROLE_LABEL[newRole]}.`})}>Change role</button></div>
        <div className="flex flex-wrap gap-2">
          {u.status==='active'?<button className="btn-danger btn-small" onClick={()=>setConfirm({title:'Suspend account?',message:<><b>{u.name}</b> will be signed out immediately and cannot log in until reactivated. Their records are kept.</>,label:'Suspend account',danger:true,fn:()=>patch(`/api/auth/users/${u.id}`,{status:'inactive'}),ok:'Account suspended.'})}>Suspend account</button>
            :<button className="btn-primary btn-small" onClick={()=>setConfirm({title:u.status==='pending_approval'?'Approve account?':'Reactivate account?',message:<><b>{u.name}</b> will be able to log in{u.role==='caregiver'?' and receive caregiving tasks':''}.</>,label:u.status==='pending_approval'?'Approve':'Reactivate',fn:()=>patch(`/api/auth/users/${u.id}`,{status:'active'}),ok:'Account activated.'})}>{u.status==='pending_approval'?'Approve account':'Reactivate account'}</button>}
          <button className="btn-light btn-small" onClick={()=>setConfirm({title:'Issue a password reset code?',message:<>A one-time code for <b>{u.name}</b> will be shown to you. It expires in 1 hour.</>,label:'Issue code',fn:async()=>{ const r=await post(`/api/auth/users/${u.id}/reset-code`); setCode(r); return r; }})}>Issue reset code</button></div></>}
      </section>}

      <section><h3 className="text-lg font-black mb-2">Recent activity</h3>{data.recent_activity.length?<ul className="divide-y">{data.recent_activity.map(a=><li key={a.id} className="py-2 flex justify-between gap-3"><div className="min-w-0"><b>{actionLabel(a.action)}</b><div className="text-sm text-slate-500 truncate">{detailsText(a.details)}</div></div><span className="text-sm text-slate-500 whitespace-nowrap">{fmtDateTime(a.created_at)}</span></li>)}</ul>:<p className="text-slate-500">No activity recorded.</p>}</section>
    </div>}
    {confirm&&<ConfirmDialog title={confirm.title} message={confirm.message} confirmLabel={confirm.label} danger={confirm.danger} busy={busy} onCancel={()=>setConfirm(null)} onConfirm={()=>run(confirm.fn,confirm.ok)}/>}
    {code&&<Modal title="Password reset code" onClose={()=>setCode(null)} footer={<button className="btn-primary btn-small" onClick={()=>setCode(null)} data-autofocus>Done</button>}>
      <p>Give this code to <b>{u?.name}</b> in person or by phone. They enter it on the login page under “Forgot password”.</p>
      <p className="my-4 text-center text-4xl font-black tracking-[0.3em] tabular-nums select-all">{code.reset_code}</p><p className="text-sm text-slate-600">Works once · expires {fmtDateTime(code.expires_at)}. It is not shown again.</p></Modal>}
  </Modal>;
}

function CreateUser({onClose,onCreated,toast}){
  const [form,setForm]=useState({name:'',email:'',phone:'',role:'family'}); const [busy,setBusy]=useState(false); const [result,setResult]=useState(null); const [err,setErr]=useState('');
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  async function submit(e){ e.preventDefault(); setBusy(true); setErr(''); try{ const r=await post('/api/auth/users',form); setResult(r); onCreated(); toast(`${r.user.name} created.`); }catch(e){ setErr(e.message); }finally{ setBusy(false); } }
  if(result) return <Modal title="Account created" onClose={onClose} footer={<button className="btn-primary btn-small" onClick={onClose} data-autofocus>Done</button>}>
    <p><b>{result.user.name}</b> ({ROLE_LABEL[result.user.role]}) has been created. Give them this one-time setup code. On the login page they choose <b>Forgot password</b>, enter their email, this code and a new password.</p>
    <p className="my-4 text-center text-4xl font-black tracking-[0.3em] select-all">{result.setup_code}</p><p className="text-sm text-slate-600">Expires {fmtDateTime(result.expires_at)}. It is not shown again.</p></Modal>;
  return <Modal title="Add user" onClose={onClose}>
    <form className="space-y-4" onSubmit={submit}>
      {err&&<div className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800 font-semibold" role="alert">{err}</div>}
      <Field label="Full name" required value={form.name} onChange={e=>set('name',e.target.value)} data-autofocus/>
      <Field label="Email" type="email" required value={form.email} onChange={e=>set('email',e.target.value)}/>
      <Field label="Phone (optional)" value={form.phone} onChange={e=>set('phone',e.target.value)}/>
      <Field label="Role" options={ROLES.map(r=>({value:r,label:ROLE_LABEL[r]}))} value={form.role} onChange={e=>set('role',e.target.value)}/>
      {['admin','coordinator'].includes(form.role)&&<p className="text-sm text-amber-900">This role can see sensitive information about every elderly person.</p>}
      <p className="text-sm text-slate-600">You do not set a password. The new user receives a one-time setup code and chooses their own password.</p>
      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2"><button type="button" className="btn-light btn-small" onClick={onClose}>Cancel</button><button className="btn-primary btn-small" disabled={busy}>{busy?'Creating…':'Create user'}</button></div>
    </form></Modal>;
}

// ---------- Audit log ----------
export function AuditLog(){
  const [action,setAction]=useState(''); const [q,setQ]=useState(''); const [page,setPage]=useState(1); const dq=useDebounced(q);
  useEffect(()=>setPage(1),[action,dq]);
  const qs=new URLSearchParams({page:String(page),page_size:'25',...(action?{action}:{}),...(dq?{q:dq}:{})}).toString();
  const {data,error,reload}=useData(`/api/audit-logs?${qs}`);
  return <div className="space-y-5"><div><h2 className="text-3xl font-black">Audit log</h2><p className="text-slate-500">Append-only record of sign-ins, account changes, denied access and settings changes. Entries cannot be edited or deleted.</p></div>
    <section className="card grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end" aria-label="Filters">
      <Field label="Action" options={[{value:'',label:'All actions'},...(data?.actions||[]).map(a=>({value:a,label:actionLabel(a)}))]} value={action} onChange={e=>setAction(e.target.value)}/>
      <label className="block"><span className="label">Search details</span><input className="input" type="search" value={q} onChange={e=>setQ(e.target.value)} placeholder="e.g. role, settings, email"/></label>
      <button className="btn-light" onClick={reload}>↻ Refresh</button></section>
    <section className="card">{error?<ErrorState error={error} onRetry={reload}/>:!data?<SkeletonRows rows={8}/>:!data.audit_logs.length?<p className="text-center text-slate-500 py-10">No audit entries match.</p>:<>
      <div className="overflow-x-auto"><table className="w-full text-left min-w-[720px]"><thead><tr className="border-b text-slate-600"><th className="py-3 pr-3">Time</th><th className="pr-3">Actor</th><th className="pr-3">Action</th><th className="pr-3">Affected record</th><th>Details</th></tr></thead>
        <tbody>{data.audit_logs.map(a=><tr key={a.id} className="border-b last:border-0 align-top"><td className="py-2 pr-3 whitespace-nowrap">{fmtDateTime(a.created_at)}</td>
          <td className="py-2 pr-3">{a.actor_name||<span className="text-slate-500">System / anonymous</span>}{a.actor_email&&<div className="text-sm text-slate-500">{a.actor_email}</div>}</td>
          <td className="py-2 pr-3"><span className={`badge ${a.action==='authorization_denied'?'bg-red-100 text-red-800':'bg-slate-100 text-slate-800'}`}>{actionLabel(a.action)}</span></td>
          <td className="py-2 pr-3">{a.target_name||a.entity_type}{a.entity_id&&!a.target_name&&<div className="text-xs text-slate-500 break-all">{a.entity_id}</div>}</td>
          <td className="py-2 text-sm">{detailsText(a.details)}</td></tr>)}</tbody></table></div>
      <Pagination page={data.page} pages={data.pages} total={data.total} label="entries" onPage={setPage}/></>}</section></div>;
}
