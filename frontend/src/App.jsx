import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { api, post, put, patch, del, SESSION_EXPIRED_EVENT } from './api.js';
import { Badge, Field, useData, LoadState, Empty, Stat } from './ui.jsx';
import { BrandLogo } from './components/BrandLogo.jsx';
import { DashboardShell } from './components/DashboardShell.jsx';
import { Avatar, AvatarEditor } from './components/Avatar.jsx';
import { AppointmentReminders } from './components/AppointmentReminders.jsx';
import { addDays, nowInAppZone, scheduleError, splitAppointments, transportSlots } from './time.js';

// ---------- Route-level code splitting ----------
// Large pages are separate JS chunks so the first screen downloads and parses only what it needs.
// Chunks are prefetched in the background when the browser is idle, and a chunk that is already
// loaded renders synchronously (no loading flash), so navigation stays instant.
function chunk(load){
  let mod=null, pending=null;
  const get=()=>pending||(pending=load().then(m=>(mod=m),e=>{ pending=null; throw e; }));
  return { get, loaded:()=>mod };
}
const CHUNKS={
  auth:chunk(()=>import('./components/AuthPage.jsx')),
  admin:chunk(()=>import('./admin.jsx')),
  elderly:chunk(()=>import('./components/dashboards/ElderlyDashboard.jsx')),
  family:chunk(()=>import('./components/dashboards/FamilyDashboard.jsx')),
  caregiver:chunk(()=>import('./components/dashboards/CaregiverDashboard.jsx')),
  coordinator:chunk(()=>import('./components/dashboards/CoordinatorDashboard.jsx')),
  complaints:chunk(()=>import('./components/Complaints.jsx')),
  emergency:chunk(()=>import('./components/EmergencyCenter.jsx')),
  notifications:chunk(()=>import('./components/NotificationsCenter.jsx')),
  analytics:chunk(()=>import('./components/AnalyticsReports.jsx')),
};
const RELOAD_FLAG='sec_chunk_reload';
function fromChunk(c,name){
  return lazy(()=>{
    const m=c.loaded();
    if(m) return { then:resolve=>resolve({ default:m[name] }) }; // already loaded: resolve synchronously
    return c.get().then(m2=>{ try{ sessionStorage.removeItem(RELOAD_FLAG); }catch{} return { default:m2[name] }; },err=>{
      // After a redeploy an open tab may ask for a chunk file that no longer exists: reload once
      // to pick up the new build instead of showing a blank page.
      let reloaded=false; try{ reloaded=sessionStorage.getItem(RELOAD_FLAG)==='1'; if(!reloaded) sessionStorage.setItem(RELOAD_FLAG,'1'); }catch{}
      if(!reloaded){ location.reload(); return new Promise(()=>{}); }
      throw err;
    });
  });
}
const AuthPage=fromChunk(CHUNKS.auth,'AuthPage');
const AdminDashboard=fromChunk(CHUNKS.admin,'AdminDashboard');
const UserManagement=fromChunk(CHUNKS.admin,'UserManagement');
const AuditLog=fromChunk(CHUNKS.admin,'AuditLog');
const ElderlyDashboard=fromChunk(CHUNKS.elderly,'ElderlyDashboard');
const FamilyDashboard=fromChunk(CHUNKS.family,'FamilyDashboard');
const CaregiverDashboard=fromChunk(CHUNKS.caregiver,'CaregiverDashboard');
const CoordinatorDashboard=fromChunk(CHUNKS.coordinator,'CoordinatorDashboard');
const ComplaintBox=fromChunk(CHUNKS.complaints,'ComplaintBox');
const ComplaintManagement=fromChunk(CHUNKS.complaints,'ComplaintManagement');
const EmergencyCenter=fromChunk(CHUNKS.emergency,'EmergencyCenter');
const NotificationsCenter=fromChunk(CHUNKS.notifications,'NotificationsCenter');
const AnalyticsReports=fromChunk(CHUNKS.analytics,'AnalyticsReports');
// Chunks each role can open (navigation already limits pages per role; the backend enforces access).
const ROLE_CHUNKS={
  elderly:['elderly','emergency','notifications','complaints'],
  family:['family','emergency','notifications','complaints'],
  caregiver:['caregiver','emergency','notifications'],
  coordinator:['coordinator','emergency','notifications','complaints','analytics'],
  admin:['admin','emergency','notifications','complaints','analytics'],
};
const DASHBOARD_CHUNKS=['elderly','family','caregiver','coordinator','admin'];
function prefetchWhenIdle(names){
  const run=()=>{ for(const n of names) CHUNKS[n]?.get().catch(()=>{}); };
  if(typeof window.requestIdleCallback==='function'){ const id=requestIdleCallback(run,{timeout:2000}); return()=>cancelIdleCallback(id); }
  const t=setTimeout(run,300); return()=>clearTimeout(t);
}
const Splash=()=>(
  <div className="min-h-screen bg-brand-canvas flex flex-col items-center justify-center gap-4" aria-busy="true">
    <BrandLogo variant="full" theme="light" size="md" />
    <p className="text-sm font-semibold text-brand-muted">Loading your care workspace…</p>
  </div>
);

function Requests({user,profiles}){
  const {data,error,reload}=useData('/api/requests'); const cats=useData('/api/categories'); const cgs=useData('/api/caregivers');
  const [form,setForm]=useState({elderly_id:'',category:'Shopping',description:'',priority:'normal'}); const [assign,setAssign]=useState({});
  const pid=form.elderly_id||profiles[0]?.id||'';
  async function create(){ if(!pid){alert('No elderly profile is linked to this account yet.');return;} try{await post('/api/requests',{...form,elderly_id:pid}); setForm(f=>({...f,description:''})); reload();}catch(e){alert(e.message);} }
  async function act(path,body,method='PATCH'){ try{await api(path,{method,body:JSON.stringify(body)}); reload();}catch(e){alert(e.message);} }
  return <div className="space-y-5"><h2 className="text-3xl font-black">Assistance Requests</h2>
    {(user.role==='elderly'||user.role==='family')&&<section className="card space-y-4"><h3 className="text-xl font-black">New assistance request</h3>
      <div className="grid sm:grid-cols-3 gap-4">
        <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={pid} onChange={e=>setForm({...form,elderly_id:e.target.value})}/>
        <Field label="Category" options={(cats.data?.categories||[]).map(c=>c.name)} value={form.category} onChange={e=>setForm({...form,category:e.target.value})}/>
        <Field label="Priority" options={['low','normal','high','urgent']} value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})}/>
      </div>
      <Field label="What help do you need?" textarea value={form.description} onChange={e=>setForm({...form,description:e.target.value})} placeholder="Example: Please buy weekly groceries"/>
      <button className="btn-primary" onClick={create}>Submit request</button></section>}
    {(user.role==='coordinator'||user.role==='admin')&&<p className="font-semibold text-slate-600">Triage queue: assign Submitted requests to an available caregiver below. This is also the Assignment Console.</p>}
    <div className="grid lg:grid-cols-2 gap-4">{(data?.requests||[]).map(r=><article key={r.id} className="card space-y-2">
      <div className="flex justify-between gap-3"><h3 className="text-xl font-black">{r.category}</h3><Badge>{r.status}</Badge></div>
      <p>{r.description}</p><p className="text-slate-500">Elderly: <b>{r.elderly_name||'—'}</b> · Priority: <b className="capitalize">{r.priority}</b>{r.caregiver_name&&<> · Caregiver: <b>{r.caregiver_name}</b></>}</p>
      <p className="text-sm text-slate-400">{new Date(r.created_at).toLocaleString()}</p>
      {(user.role==='coordinator'||user.role==='admin')&&['Submitted','Assigned'].includes(r.status)&&<div className="flex flex-col sm:flex-row gap-2">
        <select className="input" value={assign[r.id]||''} onChange={e=>setAssign({...assign,[r.id]:e.target.value})}><option value="">Select caregiver</option>{(cgs.data?.caregivers||[]).filter(c=>c.status==='approved').map(c=><option key={c.id} value={c.id}>{c.name} ({c.availability})</option>)}</select>
        <button className="btn-primary btn-small" onClick={()=>act(`/api/requests/${r.id}/assign`,{caregiver_id:assign[r.id]},'POST')}>Assign</button></div>}
      <div className="flex flex-wrap gap-2">
        {r.status==='Submitted'&&<button className="btn-light btn-small" onClick={()=>act(`/api/requests/${r.id}/status`,{status:'Cancelled'})}>Cancel request</button>}
        {(user.role==='elderly'||user.role==='family')&&r.status==='Completed'&&<FeedbackBox requestId={r.id}/>}
      </div></article>)}</div>
    {!data?<LoadState error={error}/>:!data.requests?.length&&<Empty text="No assistance requests yet."/>}</div>;
}
function FeedbackBox({requestId}){ const [rating,setRating]=useState('5'); const [comments,setComments]=useState('');
  return <div className="w-full border-t pt-3 space-y-2"><b>Rate this service</b><div className="flex gap-2"><select className="input" value={rating} onChange={e=>setRating(e.target.value)}>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} ★</option>)}</select>
  <input className="input" placeholder="Comments" value={comments} onChange={e=>setComments(e.target.value)}/>
  <button className="btn-accent btn-small" onClick={async()=>{try{await post('/api/feedback',{request_id:requestId,rating,comments});alert('Thank you for your feedback.');}catch(e){alert(e.message);}}}>Send</button></div></div>; }

function Tasks({user}){
  const {data,error,reload}=useData('/api/tasks'); const [notes,setNotes]=useState({});
  async function act(id,action){ try{await patch(`/api/tasks/${id}/status`,{action,notes:notes[id]}); reload();}catch(e){alert(e.message);} }
  return <div className="space-y-5"><h2 className="text-3xl font-black">{user.role==='caregiver'?'My Care Tasks':'Caregiver Tasks'}</h2>
    {user.role==='caregiver'&&<Availability user={user}/>}
    <div className="grid lg:grid-cols-2 gap-4">{(data?.tasks||[]).map(t=><article key={t.id} className="card space-y-2">
      <div className="flex justify-between"><h3 className="text-xl font-black">{t.category||'Care task'}</h3><Badge>{t.status}</Badge></div>
      <p>{t.description}</p><p className="text-slate-500">Elderly: <b>{t.elderly_name}</b>{t.address&&<> · {t.address}</>} · Caregiver: <b>{t.caregiver_name}</b></p>
      {t.notes&&<p className="bg-primarylight rounded-xl p-3">Notes: {t.notes}</p>}
      <input className="input" placeholder="Add task notes" value={notes[t.id]||''} onChange={e=>setNotes({...notes,[t.id]:e.target.value})}/>
      <div className="flex flex-wrap gap-2">
        {t.status==='Assigned'&&<button className="btn-primary btn-small" onClick={()=>act(t.id,'accept')}>Accept task</button>}
        {t.status==='Accepted'&&<button className="btn-accent btn-small" onClick={()=>act(t.id,'start')}>Start work</button>}
        {t.status==='In Progress'&&<button className="btn-primary btn-small" onClick={()=>act(t.id,'complete')}>Complete task</button>}
      </div></article>)}</div>{!data?<LoadState error={error}/>:!data.tasks?.length&&<Empty text="No tasks assigned yet."/>}</div>;
}
function Availability({user}){ const [v,setV]=useState('available');
  useEffect(()=>{ let live=true; api('/api/caregivers').then(d=>{ const me=(d.caregivers||[]).find(c=>c.user_id===user.id||c.user?.id===user.id); if(live&&me?.availability) setV(me.availability); }).catch(()=>{}); return()=>{ live=false; }; },[user.id]);
  return <section className="card flex flex-col sm:flex-row gap-3 sm:items-end"><div className="flex-1"><Field label="My availability" options={['available','busy','offline']} value={v} onChange={e=>setV(e.target.value)}/></div>
  <button className="btn-primary" onClick={async()=>{try{await patch('/api/caregivers/me/availability',{availability:v});alert('Availability updated.');}catch(e){alert(e.message);}}}>Save availability</button></section>; }

function Medications({profiles}){
  const {data,error,reload}=useData('/api/medications'); const [form,setForm]=useState({elderly_id:'',name:'',dosage:'',schedule_time:'08:00',frequency:'Daily'});
  const pid=form.elderly_id||profiles[0]?.id||'';
  async function create(){ if(!pid){alert('No elderly profile is linked to this account yet.');return;} try{await post('/api/medications',{...form,elderly_id:pid});setForm(f=>({...f,name:'',dosage:''}));reload();}catch(e){alert(e.message);} }
  async function record(id,status){try{await post(`/api/medications/${id}/record`,{status});reload();}catch(e){alert(e.message);}}
  return <div className="space-y-5"><h2 className="text-3xl font-black">💊 Medications &amp; Reminders</h2>
    <section className="card space-y-4"><h3 className="text-xl font-black">Add medication</h3><div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
      <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={pid} onChange={e=>setForm({...form,elderly_id:e.target.value})}/>
      <Field label="Medicine name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/>
      <Field label="Dosage" value={form.dosage} onChange={e=>setForm({...form,dosage:e.target.value})} placeholder="500 mg, 1 tablet"/>
      <Field label="Time" type="time" value={form.schedule_time} onChange={e=>setForm({...form,schedule_time:e.target.value})}/>
      <Field label="Frequency" value={form.frequency} onChange={e=>setForm({...form,frequency:e.target.value})}/></div>
      <button className="btn-primary" onClick={create}>Add medication</button></section>
    <div className="grid lg:grid-cols-2 gap-4">{(data?.medications||[]).map(m=><article key={m.id} className="card space-y-2">
      <div className="flex justify-between"><h3 className="text-xl font-black">{m.name}</h3><Badge>{m.reminder_status}</Badge></div>
      <p className="text-lg">{m.dosage} · <b>{m.schedule_time}</b> · {m.frequency}</p>
      {m.last_record&&<p className="text-slate-500">Last: {m.last_record.status} at {new Date(m.last_record.recorded_at).toLocaleString()}</p>}
      <div className="flex flex-wrap gap-2"><button className="btn-primary btn-small" onClick={()=>record(m.id,'taken')}>✓ Mark taken</button>
      <button className="btn-light btn-small" onClick={()=>record(m.id,'skipped')}>Mark skipped</button>
      <button className="btn-light btn-small" onClick={async()=>{const t=prompt('New reminder time (HH:MM, 24-hour)',m.schedule_time);if(t===null)return;const v=t.trim();if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)){alert('Please enter the time as HH:MM (24-hour), for example 08:00.');return;}try{await put(`/api/medications/${m.id}`,{schedule_time:v});reload();}catch(e){alert(e.message);}}}>Edit time</button>
      <button className="btn-light btn-small" onClick={async()=>{if(confirm('Delete this medication?')){try{await del(`/api/medications/${m.id}`);reload();}catch(e){alert(e.message);}}}}>Delete</button></div></article>)}</div>
    {!data?<LoadState error={error}/>:!data.medications?.length&&<Empty text="No medications yet."/>}</div>;
}
// Appointments: read-only reminders for everyone who can see them, plus a clearly separate
// "Manage Appointments" section for people who may change them (elderly: own profile; family:
// linked profiles; coordinator/admin: everyone). Caregivers only see reminders. The API enforces
// the same rules on every change.
const MANAGE_APPOINTMENT_ROLES=['elderly','family','coordinator','admin'];
function Appointments({user,profiles}){
  const {data,error,reload}=useData('/api/appointments');
  const canManage=MANAGE_APPOINTMENT_ROLES.includes(user.role)&&profiles.length>0;
  const [pid,setPid]=useState('');
  const list=(data?.appointments||[]).filter(a=>!pid||a.elderly_id===pid);
  const subtitle={elderly:'Your upcoming doctor visits and check-ups.',family:'Doctor visits for the people linked to your account.',caregiver:'Appointments of the elderly people assigned to you.',coordinator:'Upcoming appointments across all elderly people.',admin:'Upcoming appointments across all elderly people.'}[user.role];
  return <div className="space-y-5"><div><h2 className="text-3xl font-black">📅 Appointment Reminders</h2><p className="text-brand-muted mt-1">{subtitle}</p></div>
    {profiles.length>1&&<div className="card max-w-md"><Field label="Show reminders for" options={[{value:'',label:'Everyone'},...profiles.map(p=>({value:p.id,label:p.name||'Elderly profile'}))]} value={pid} onChange={e=>setPid(e.target.value)}/></div>}
    {!data?<LoadState error={error}/>:<AppointmentReminders appointments={list} showElderly={user.role!=='elderly'} emptyText={user.role==='elderly'?'You have no upcoming appointments.':'No upcoming appointments.'}/>}
    {canManage&&<AppointmentManagement user={user} profiles={profiles} appointments={data?.appointments||[]} reload={reload}/>}
    {MANAGE_APPOINTMENT_ROLES.includes(user.role)&&!profiles.length&&<p className="card text-brand-muted">No elderly profile is linked to this account yet, so there are no appointments to manage.</p>}
  </div>;
}
const EMPTY_APPT={elderly_id:'',provider:'',location:'',appointment_date:'',appointment_time:'10:00',reason:''};
function apptFormError(f,now){
  if(!f.provider.trim()) return 'Please enter the doctor\'s name.';
  if(!f.appointment_date) return 'Please choose the appointment date.';
  if(!f.appointment_time) return 'Please choose the appointment time.';
  if(f.appointment_date<now.date||(f.appointment_date===now.date&&f.appointment_time<=now.time)) return `This date and time has already passed (it is now ${now.time} in Pakistan). Please choose a later time.`;
  return null;
}
function AppointmentForm({profiles,value,onChange,showPerson}){
  const now=nowInAppZone(); const set=(k,v)=>onChange({...value,[k]:v});
  return <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
    {showPerson&&<Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={value.elderly_id} onChange={e=>set('elderly_id',e.target.value)}/>}
    <Field label="Doctor's name" required maxLength={120} value={value.provider} onChange={e=>set('provider',e.target.value)}/>
    <Field label="Hospital / clinic (optional)" maxLength={200} value={value.location} onChange={e=>set('location',e.target.value)}/>
    <Field label="Date" type="date" required min={now.date} value={value.appointment_date} onChange={e=>set('appointment_date',e.target.value)}/>
    <Field label="Time" type="time" required value={value.appointment_time} onChange={e=>set('appointment_time',e.target.value)}/>
    <Field label="Reason" maxLength={500} value={value.reason} onChange={e=>set('reason',e.target.value)}/>
  </div>;
}
function AppointmentManagement({user,profiles,appointments,reload}){
  const staff=user.role==='coordinator'||user.role==='admin';
  const showPerson=profiles.length>1;
  const [form,setForm]=useState({...EMPTY_APPT,elderly_id:profiles[0]?.id||''});
  const [editing,setEditing]=useState(null); // { id, ...fields }
  const [busy,setBusy]=useState(''); const [msg,setMsg]=useState(null);
  const [showPast,setShowPast]=useState(false);
  const now=nowInAppZone(); const {upcoming,history}=splitAppointments(appointments,now);
  const rows=showPast?[...upcoming,...history]:upcoming;
  async function run(key,fn,ok){ setBusy(key); setMsg(null); try{ await fn(); setMsg({type:'success',text:ok}); reload(); return true; }catch(e){ setMsg({type:'error',text:e.message||'Something went wrong. Please try again.'}); return false; }finally{ setBusy(''); } }
  async function add(){
    const f={...form,elderly_id:form.elderly_id||profiles[0]?.id||''}; const err=apptFormError(f,nowInAppZone()); if(err){ setMsg({type:'error',text:err}); return; }
    if(await run('add',()=>post('/api/appointments',f),'Appointment added. It now appears in the reminders.')) setForm({...EMPTY_APPT,elderly_id:f.elderly_id});
  }
  async function saveEdit(){
    const {id,...f}=editing; const old=appointments.find(a=>a.id===id);
    const moved=old&&(old.appointment_date!==f.appointment_date||old.appointment_time!==f.appointment_time);
    const err=!f.provider.trim()?'Please enter the doctor\'s name.':moved?apptFormError(f,nowInAppZone()):null; if(err){ setMsg({type:'error',text:err}); return; }
    if(await run('edit:'+id,()=>put(`/api/appointments/${id}`,{provider:f.provider,location:f.location,appointment_date:f.appointment_date,appointment_time:f.appointment_time,reason:f.reason}),'Appointment updated.')) setEditing(null);
  }
  const cancel=a=>{ if(confirm(`Cancel the appointment with ${a.provider} on ${a.appointment_date} at ${a.appointment_time}?`)) run('cancel:'+a.id,()=>patch(`/api/appointments/${a.id}/status`,{status:'Cancelled'}),'Appointment cancelled.'); };
  const complete=a=>run('done:'+a.id,()=>patch(`/api/appointments/${a.id}/status`,{status:'Completed'}),'Appointment marked as completed.');
  return <section className="card space-y-5" aria-labelledby="manage-appointments-title">
    <div><h3 id="manage-appointments-title" className="text-2xl font-black">Manage Appointments</h3>
      <p className="text-sm text-brand-muted">{staff?'Add, edit or cancel appointments for any elderly person.':user.role==='family'?'Add, edit or cancel appointments for the people linked to your account.':'Add, edit or cancel your own appointments.'} Changes appear in the reminders straight away.</p></div>
    <div aria-live="polite">{msg&&<p role={msg.type==='error'?'alert':'status'} className={`rounded-xl border p-3 font-semibold ${msg.type==='error'?'border-red-200 bg-red-50 text-red-800':'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{msg.text}</p>}</div>
    <div className="rounded-xl border border-brand-border p-4 space-y-4"><h4 className="text-lg font-black">Add an appointment</h4>
      {!showPerson&&user.role!=='elderly'&&<p className="text-sm text-brand-muted">For: <b className="text-brand-forest">{profiles[0]?.name||'Elderly profile'}</b></p>}
      <AppointmentForm profiles={profiles} value={form} onChange={setForm} showPerson={showPerson}/>
      <button className="btn-primary min-h-[48px]" disabled={Boolean(busy)} onClick={add}>{busy==='add'?'Adding…':'Add appointment'}</button></div>
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-lg font-black">{showPast?'All appointments':'Upcoming appointments'} ({rows.length})</h4>
        {history.length>0&&<button type="button" className="btn-light btn-small min-h-[44px]" aria-pressed={showPast} onClick={()=>setShowPast(v=>!v)}>{showPast?'Hide past and cancelled':`Show past and cancelled (${history.length})`}</button>}</div>
      {!rows.length&&<p className="text-brand-muted rounded-xl bg-brand-canvas/40 p-4">No upcoming appointments to manage.</p>}
      <div className="grid lg:grid-cols-2 gap-4">{rows.map(a=>{ const isEditing=editing?.id===a.id; const active=!['Cancelled','Completed'].includes(a.status);
        return <article key={a.id} className="rounded-xl border border-brand-border p-4 space-y-3">
          <div className="flex justify-between gap-2"><h5 className="text-lg font-black break-words">{a.provider}{a.elderly_name&&user.role!=='elderly'&&<span className="font-semibold text-brand-muted"> · {a.elderly_name}</span>}</h5><Badge>{a.status}</Badge></div>
          {isEditing?<><AppointmentForm profiles={profiles} value={editing} onChange={setEditing} showPerson={false}/>
            <div className="flex flex-wrap gap-2"><button className="btn-primary btn-small min-h-[44px]" disabled={Boolean(busy)} onClick={saveEdit}>{busy==='edit:'+a.id?'Saving…':'Save changes'}</button><button className="btn-light btn-small min-h-[44px]" onClick={()=>setEditing(null)}>Cancel editing</button></div></>
          :<><p>📅 {a.appointment_date} at {a.appointment_time}</p><p className="text-slate-500">{a.location||'No clinic given'} · {a.reason||'No reason given'}</p>
            {active&&<div className="flex flex-wrap gap-2">
              <button className="btn-light btn-small min-h-[44px]" disabled={Boolean(busy)} onClick={()=>{setMsg(null);setEditing({id:a.id,elderly_id:a.elderly_id,provider:a.provider||'',location:a.location||'',appointment_date:a.appointment_date||'',appointment_time:a.appointment_time||'',reason:a.reason||''});}} aria-label={`Edit appointment with ${a.provider}`}>Edit</button>
              <button className="btn-light btn-small min-h-[44px]" disabled={Boolean(busy)} onClick={()=>cancel(a)} aria-label={`Cancel appointment with ${a.provider}`}>{busy==='cancel:'+a.id?'Cancelling…':'Cancel appointment'}</button>
              <button className="btn-primary btn-small min-h-[44px]" disabled={Boolean(busy)} onClick={()=>complete(a)}>{busy==='done:'+a.id?'Saving…':'Mark completed'}</button></div>}</>}
        </article>; })}</div>
    </div>
  </section>;
}
function Emergency({user,profiles}){
  const {data,error,reload}=useData('/api/emergency'); const [pid,setPid]=useState(''); const [desc,setDesc]=useState('Emergency help requested from SOS button.');
  const elderlyId=pid||profiles[0]?.id||'';
  async function sos(){if(!confirm('Send emergency SOS now?'))return;try{await post('/api/emergency',{elderly_id:elderlyId,alert_type:'SOS',description:desc});reload();alert('SOS recorded. Contacts notified in priority order.');}catch(e){alert(e.message);}}
  return <div className="space-y-5"><h2 className="text-3xl font-black">🚨 Emergency Alerts</h2>
    {(user.role==='elderly'||user.role==='family')&&<section className="card space-y-4 border-red-200">
      <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={elderlyId} onChange={e=>setPid(e.target.value)}/>
      <Field label="What happened?" textarea value={desc} onChange={e=>setDesc(e.target.value)}/>
      <button onClick={sos} className="w-full rounded-3xl bg-danger text-white font-black text-3xl" style={{minHeight:100}}>🆘 Press SOS</button>
      <p className="text-slate-500">This system records the alert and notifies contacts. It does not replace professional emergency services — call emergency services in a life-threatening emergency.</p></section>}
    <div className="space-y-4">{(data?.alerts||[]).map(a=><article key={a.id} className="card space-y-2">
      <div className="flex justify-between"><h3 className="text-xl font-black">{a.alert_type} — {a.elderly_name}</h3><Badge>{a.status}</Badge></div>
      <p>{a.description}</p><p className="text-slate-500">{a.address} {a.emergency_notes&&<>· {a.emergency_notes}</>} · {new Date(a.created_at).toLocaleString()}</p>
      {!!a.deliveries?.length&&<div className="bg-red-50 rounded-xl p-3"><b>Contacts notified in priority order:</b>{a.deliveries.map(d=><div key={d.id}>{d.priority}. {d.contact_name} ({d.phone}) — {d.delivery_status}</div>)}</div>}
      {a.outcome&&<p className="bg-green-50 rounded-xl p-3">Outcome: {a.outcome}</p>}
      {a.status==='Active'&&['caregiver','coordinator','admin','family'].includes(user.role)&&<button className="btn-primary btn-small" onClick={async()=>{const o=prompt('Outcome','Help reached and situation is safe.');if(o!==null){await patch(`/api/emergency/${a.id}/resolve`,{outcome:o});reload();}}}>Resolve alert</button>}
    </article>)}</div>{!data?<LoadState error={error}/>:!data.alerts?.length&&<Empty text="No emergency alerts."/>}</div>;
}
// Caregivers a coordinator/admin may assign to a trip: approved profile, active account, not offline.
// The API enforces the same rules; this only keeps the list honest.
function assignableCaregivers(list){
  return (list||[]).filter(c=>c.status==='approved'&&(c.user?.status||'active')==='active'&&c.availability!=='offline')
    .sort((a,b)=>(a.availability==='available'?0:1)-(b.availability==='available'?0:1)||String(a.name||'').localeCompare(String(b.name||'')));
}
const AVAILABILITY_LABEL={available:'Available',busy:'Busy'};
function TripCaregiverAssign({trip,caregivers,loadError,onDone}){
  const [open,setOpen]=useState(false); const [q,setQ]=useState(''); const [sel,setSel]=useState(trip.assigned_caregiver_id||''); const [busy,setBusy]=useState(false); const [msg,setMsg]=useState(null);
  const options=assignableCaregivers(caregivers);
  const shown=options.filter(c=>!q.trim()||`${c.name||''} ${c.specialization||''}`.toLowerCase().includes(q.trim().toLowerCase()));
  async function save(){
    if(!sel){ setMsg({type:'error',text:'Please choose a caregiver.'}); return; }
    setBusy(true); setMsg(null);
    try{ await patch(`/api/transport/${trip.id}`,{assigned_caregiver_id:sel}); setOpen(false); onDone('Caregiver assigned.'); }
    catch(e){ setMsg({type:'error',text:e.message||'Could not assign the caregiver.'}); }
    finally{ setBusy(false); }
  }
  if(!open) return <button className="btn-primary btn-small min-h-[44px]" onClick={()=>{setOpen(true);setMsg(null);}}>{trip.assigned_caregiver_id?'Change caregiver':'Assign caregiver'}</button>;
  return <div className="w-full rounded-xl border border-brand-border p-3 space-y-3" role="group" aria-label={`Assign a caregiver to the trip to ${trip.destination}`}>
    {loadError?<p role="alert" className="text-sm font-semibold text-red-800">Could not load caregivers: {loadError}</p>
    :!caregivers?<p className="text-sm text-brand-muted">Loading caregivers…</p>
    :!options.length?<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">No caregivers are available to assign right now. Caregivers must be approved, active and not offline.</p>
    :<>{options.length>5&&<Field label="Search caregivers" value={q} onChange={e=>setQ(e.target.value)} placeholder="Name or specialty"/>}
      <Field label="Caregiver" options={[{value:'',label:shown.length?'Choose a caregiver':'No caregivers match your search'},...shown.map(c=>({value:c.id,label:`${c.name||'Caregiver'} · ${AVAILABILITY_LABEL[c.availability]||c.availability||'Unknown'} · ${c.specialization||'General care'}`}))]} value={shown.some(c=>c.id===sel)?sel:''} onChange={e=>{setSel(e.target.value);setMsg(null);}}/></>}
    {msg&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800">{msg.text}</p>}
    <div className="flex flex-wrap gap-2">{options.length>0&&<button className="btn-primary btn-small min-h-[44px]" disabled={busy||!sel} onClick={save}>{busy?'Saving…':'Save caregiver'}</button>}<button className="btn-light btn-small min-h-[44px]" onClick={()=>setOpen(false)}>Close</button></div>
  </div>;
}
function useStaffCaregivers(enabled){
  const [state,setState]=useState({list:null,error:''});
  useEffect(()=>{ if(!enabled) return; let live=true; api('/api/caregivers').then(d=>{ if(live) setState({list:d.caregivers||[],error:''}); }).catch(e=>{ if(live) setState({list:null,error:e.message||'Request failed'}); }); return()=>{ live=false; }; },[enabled]);
  return state;
}
function Transport({user,profiles}){
  const {data,error,reload}=useData('/api/transport');
  const staff=user.role==='coordinator'||user.role==='admin';
  const cgState=useStaffCaregivers(staff);
  const [tripMsg,setTripMsg]=useState('');
  // Re-evaluate 'now' (Asia/Karachi) every minute so past time slots disappear while the page is open.
  const [now,setNow]=useState(()=>nowInAppZone());
  useEffect(()=>{ const t=setInterval(()=>setNow(nowInAppZone()),60000); return()=>clearInterval(t); },[]);
  const [form,setForm]=useState(()=>{ const n=nowInAppZone(); const d=transportSlots(n.date,n).length?n.date:addDays(n.date,1); return {elderly_id:'',destination:'',pickup_location:'Home',travel_date:d,travel_time:transportSlots(d,n)[0]||'',notes:''}; });
  const [msg,setMsg]=useState(null); const [saving,setSaving]=useState(false);
  const pid=form.elderly_id||profiles[0]?.id||'';
  const slots=transportSlots(form.travel_date,now);
  const timeError=form.travel_date?scheduleError(form.travel_date,form.travel_time,now):null;
  // Next 14 days with at least one free slot, for quick selection.
  const quickDates=Array.from({length:14},(_,i)=>addDays(now.date,i)).filter(d=>transportSlots(d,now).length).slice(0,7);
  function setDate(d){ const s=transportSlots(d,nowInAppZone()); setMsg(null); setForm(f=>({...f,travel_date:d,travel_time:s.includes(f.travel_time)?f.travel_time:(s[0]||'')})); }
  async function create(){
    const err=!form.destination.trim()?'Please enter the destination.':scheduleError(form.travel_date,form.travel_time,nowInAppZone());
    if(err){ setMsg({type:'error',text:err}); return; }
    setSaving(true); setMsg(null);
    try{ await post('/api/transport',{...form,elderly_id:pid}); setMsg({type:'success',text:'Transport request submitted.'}); setForm(f=>({...f,destination:'',notes:''})); reload(); }
    catch(e){ setMsg({type:'error',text:e.message||'Could not submit the request.'}); }
    finally{ setSaving(false); }
  }
  async function reschedule(t){
    const d=prompt('New date (YYYY-MM-DD)',t.travel_date); if(!d) return; const tm=prompt('New time (HH:MM, 24-hour)',t.travel_time); if(!tm) return;
    const err=scheduleError(d.trim(),tm.trim(),nowInAppZone()); if(err){ alert(err); return; }
    try{ await patch(`/api/transport/${t.id}`,{travel_date:d.trim(),travel_time:tm.trim()}); reload(); }catch(e){ alert(e.message); }
  }
  return <div className="space-y-5"><h2 className="text-3xl font-black">🚗 Transportation &amp; My Trips</h2>
    {(user.role==='elderly'||user.role==='family')&&<section className="card space-y-4" aria-label="Request transport"><h3 className="text-xl font-black">Request transport</h3>
      <p className="text-sm text-brand-muted">Choose a future date and time (Pakistan time). Times that have already passed are not shown.</p>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={pid} onChange={e=>setForm({...form,elderly_id:e.target.value})}/>
      <Field label="Destination" value={form.destination} onChange={e=>setForm({...form,destination:e.target.value})}/>
      <Field label="Pickup location" value={form.pickup_location} onChange={e=>setForm({...form,pickup_location:e.target.value})}/>
      <Field label="Date" type="date" min={now.date} value={form.travel_date} onChange={e=>setDate(e.target.value)}/>
      <Field label="Time" options={slots.length?[...(slots.includes(form.travel_time)?[]:[{value:'',label:'Choose a time'}]),...slots.map(t=>({value:t,label:fmtTime(t)}))]:[{value:'',label:'No times left on this date'}]} value={slots.includes(form.travel_time)?form.travel_time:''} onChange={e=>{setMsg(null);setForm({...form,travel_time:e.target.value});}}/>
      <Field label="Notes" value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})}/></div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Available dates">{quickDates.map(d=><button key={d} type="button" aria-pressed={form.travel_date===d} className={`rounded-xl border px-3 py-2 min-h-[44px] text-sm font-bold ${form.travel_date===d?'border-primary bg-brand-mint/60 text-brand-forest':'border-brand-border bg-white text-brand-muted hover:bg-brand-canvas'}`} onClick={()=>setDate(d)}>{quickDateLabel(d,now.date)} <span className="font-semibold">· {transportSlots(d,now).length} times</span></button>)}</div>
      {(timeError||msg)&&<p role={(msg?.type||'error')==='error'?'alert':'status'} className={`rounded-xl border p-3 text-sm font-semibold ${(msg?.type||'error')==='error'?'border-red-200 bg-red-50 text-red-800':'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{msg?.text||(slots.length?timeError:'There are no times left on this date. Please choose another date.')}</p>}
      <button className="btn-primary" disabled={saving||Boolean(timeError)} onClick={create}>{saving?'Submitting…':'Submit transport request'}</button></section>}
    {tripMsg&&<p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 font-semibold text-emerald-900">{tripMsg}</p>}
    <div className="grid lg:grid-cols-2 gap-4">{(data?.trips||[]).map(t=><article key={t.id} className="card space-y-2">
      <div className="flex justify-between"><h3 className="text-xl font-black">{t.destination}</h3><Badge>{t.status}</Badge></div>
      <p>From {t.pickup_location} · {t.travel_date} at {t.travel_time}</p><p className="text-slate-500">Elderly: {t.elderly_name} {t.assigned_provider&&<>· Provider: <b>{t.assigned_provider}</b></>} {t.notes&&<>· {t.notes}</>}</p>
      <p className="text-sm">Caregiver: {t.caregiver_name?<b>{t.caregiver_name}</b>:<span className="text-brand-muted">Not assigned yet</span>}</p>
      {staff&&<div className="flex flex-wrap gap-2">
        {!['Completed','Cancelled'].includes(t.status)&&<TripCaregiverAssign trip={t} caregivers={cgState.list} loadError={cgState.error} onDone={m=>{setTripMsg(m);reload();}}/>}
        <button className="btn-light btn-small" onClick={async()=>{const p=prompt('Transport provider / driver name',t.assigned_provider||'');if(p&&p.trim()){try{await patch(`/api/transport/${t.id}`,t.status==='Submitted'?{assigned_provider:p.trim(),status:'Assigned'}:{assigned_provider:p.trim()});reload();}catch(e){alert(e.message);}}}}>Assign provider</button>
        {!['Completed','Cancelled'].includes(t.status)&&<button className="btn-light btn-small" onClick={()=>reschedule(t)}>Reschedule</button>}
        <button className="btn-light btn-small" onClick={async()=>{try{await patch(`/api/transport/${t.id}`,{status:'In Progress'});reload();}catch(e){alert(e.message);}}}>Start trip</button>
        <button className="btn-light btn-small" onClick={async()=>{try{await patch(`/api/transport/${t.id}`,{status:'Completed'});reload();}catch(e){alert(e.message);}}}>Complete</button>
        <button className="btn-light btn-small" onClick={async()=>{if(!confirm(`Cancel the trip to ${t.destination}?`))return;try{await patch(`/api/transport/${t.id}`,{status:'Cancelled'});reload();}catch(e){alert(e.message);}}}>Cancel</button></div>}
    </article>)}</div>{!data?<LoadState error={error}/>:!data.trips?.length&&<Empty text="No transport requests yet."/>}</div>;
}
const fmtTime=t=>{ const [h,m]=t.split(':').map(Number); return `${h%12||12}:${String(m).padStart(2,'0')} ${h>=12?'PM':'AM'}`; };
function quickDateLabel(d,today){ if(d===today) return 'Today'; if(d===addDays(today,1)) return 'Tomorrow'; return new Date(`${d}T00:00:00`).toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'}); }
function Notifications(){
  const {data,error,reload}=useData('/api/notifications'); const prefs=useData('/api/notification-preferences');
  const p=prefs.data?.preferences||{};
  async function toggle(k){ try{ await put('/api/notification-preferences',{[k]:p[k]==='true'?'false':'true'}); prefs.reload(); }catch(e){ alert(e.message); } }
  return <div className="space-y-5"><div className="flex flex-wrap justify-between gap-3"><h2 className="text-3xl font-black">🔔 Notifications</h2>
    <button className="btn-light btn-small" onClick={async()=>{try{await post('/api/notifications/read-all');reload();}catch(e){alert(e.message);}}}>Mark all read</button></div>
    <section className="card"><h3 className="text-xl font-black mb-3">Notification preferences</h3><div className="grid sm:grid-cols-2 gap-3">
      {[['request_updates','Request updates'],['medication_reminders','Medication reminders'],['appointment_reminders','Appointment reminders'],['emergency_alerts','Emergency alerts'],['transport_updates','Transport updates']].map(([k,label])=>
      <label key={k} className="flex items-center gap-3 text-lg font-semibold"><input type="checkbox" className="w-6 h-6 accent-emerald-700" checked={p[k]==='true'} onChange={()=>toggle(k)}/>{label}</label>)}
    </div></section>
    <div className="space-y-3">{(data?.notifications||[]).map(n=><article key={n.id} className={`card flex justify-between gap-3 ${n.status==='unread'?'border-l-8 border-l-accent':''}`}>
      <div><b className="text-lg">{n.title}</b><p>{n.message}</p><p className="text-sm text-slate-400">{new Date(n.created_at).toLocaleString()} · {n.type}</p></div>
      <div className="text-right space-y-2"><Badge>{n.status}</Badge>{n.status==='unread'&&<button className="btn-light btn-small block" onClick={async()=>{try{await patch(`/api/notifications/${n.id}/read`);reload();}catch(e){alert(e.message);}}}>Mark read</button>}</div></article>)}</div>
    {!data?<LoadState error={error}/>:!data.notifications?.length&&<Empty text="No notifications."/>}</div>;
}
function Profile({user,profiles,reloadProfiles,onUserChange}){
  const contacts=useData('/api/contacts');
  const [form,setForm]=useState({elderly_id:'',name:'',relationship:'',phone:'',email:'',priority:'1',is_emergency_contact:'true',link_email:''});
  const pid=form.elderly_id||profiles[0]?.id||'';
  const [edit,setEdit]=useState({});
  const [msg,setMsg]=useState(null);
  const [savingId,setSavingId]=useState('');
  const [addingContact,setAddingContact]=useState(false);
  const canLinkFamily=['elderly','coordinator','admin'].includes(user.role);

  async function saveProfile(p){
    setSavingId(p.id); setMsg(null);
    try{
      await put(`/api/profiles/${p.id}`,edit[p.id]||{});
      setMsg({type:'success',text:`Profile saved for ${p.name||'elderly user'}.`});
      reloadProfiles();
    }catch(e){
      setMsg({type:'error',text:e.message||'Could not save profile.'});
    }finally{ setSavingId(''); }
  }

  async function addContact(){
    if(!pid){ setMsg({type:'error',text:'No elderly profile is linked to this account yet.'}); return; }
    setAddingContact(true); setMsg(null);
    try{
      await post('/api/contacts',{
        elderly_id:pid,
        name:form.name,
        relationship:form.relationship,
        phone:form.phone,
        email:form.email,
        priority:form.priority,
        is_emergency_contact:form.is_emergency_contact,
        ...(canLinkFamily&&form.link_email.trim()?{link_email:form.link_email.trim()}:{}),
      });
      setForm(f=>({...f,name:'',relationship:'',phone:'',email:'',link_email:''}));
      setMsg({type:'success',text:form.link_email.trim()?'Contact added and linked to the family account.':'Contact added.'});
      contacts.reload();
    }catch(e){
      setMsg({type:'error',text:e.message||'Could not add contact.'});
    }finally{ setAddingContact(false); }
  }

  async function deleteContact(c){
    if(!confirm('Delete contact?')) return;
    setMsg(null);
    try{
      await del(`/api/contacts/${c.id}`);
      setMsg({type:'success',text:'Contact deleted.'});
      contacts.reload();
    }catch(e){
      setMsg({type:'error',text:e.message||'Could not delete contact.'});
    }
  }

  const ownPicture=<div className="card"><AvatarEditor userId={user.id} name={user.name} src={user.avatar_url} title="Your profile picture" onChange={u=>{ if(u) onUserChange?.(u); if(user.role==='elderly') reloadProfiles(); }}/></div>;
  // Caregivers manage only their own picture here; care profiles and contacts are not theirs to edit.
  if(user.role==='caregiver') return <div className="space-y-5"><h2 className="text-3xl font-black">👤 My Profile</h2>{ownPicture}</div>;
  return <div className="space-y-5"><h2 className="text-3xl font-black">👤 Profile &amp; Emergency Contacts</h2>
    {ownPicture}
    {msg&&<div role={msg.type==='error'?'alert':'status'} className={`rounded-xl border p-4 font-semibold ${msg.type==='error'?'border-red-200 bg-red-50 text-red-800':'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{msg.text}</div>}
    {contacts.error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800 font-semibold">{contacts.error}</div>}
    <div className="grid lg:grid-cols-2 gap-4">{profiles.map(p=><article key={p.id} className="card space-y-3">
      <div className="flex items-center gap-3"><Avatar name={p.name} src={p.user?.avatar_url} className="h-14 w-14 rounded-full bg-brand-forest text-white text-lg"/><h3 className="text-2xl font-black min-w-0 break-words">{p.name}</h3></div><p className="text-slate-500">{p.email} · {p.phone} {p.blood_group&&<>· Blood {p.blood_group}</>}</p>
      {['admin','coordinator'].includes(user.role)&&p.user_id&&p.user_id!==user.id&&<div className="rounded-xl border border-brand-border p-4"><AvatarEditor self={false} userId={p.user_id} name={p.name} src={p.user?.avatar_url} title={'Profile picture of '+(p.name||'this person')} onChange={()=>reloadProfiles()}/></div>}
      <Field label="Address" value={edit[p.id]?.address??p.address??''} onChange={e=>setEdit({...edit,[p.id]:{...edit[p.id],address:e.target.value}})}/>
      <Field label="Assistance requirements" textarea value={edit[p.id]?.assistance_requirements??p.assistance_requirements??''} onChange={e=>setEdit({...edit,[p.id]:{...edit[p.id],assistance_requirements:e.target.value}})}/>
      <Field label="Emergency notes" textarea value={edit[p.id]?.emergency_notes??p.emergency_notes??''} onChange={e=>setEdit({...edit,[p.id]:{...edit[p.id],emergency_notes:e.target.value}})}/>
      <button className="btn-primary btn-small" disabled={savingId===p.id} onClick={()=>saveProfile(p)}>{savingId===p.id?'Saving…':'Save profile'}</button></article>)}</div>
    {!profiles.length&&<div className="card border-amber-200 bg-amber-50 text-amber-950 space-y-1">
      <b className="block text-lg">No elderly profile linked to this account yet</b>
      <p className="text-sm">{user.role==='family'?'Ask the elderly person (or a coordinator/admin) to add your registered family account email under Profile & Emergency Contacts so you can view and manage their care profile.':'Ask a coordinator or administrator to create or link an elderly profile.'}</p>
    </div>}
    {profiles.length>0&&<section className="card space-y-4"><h3 className="text-xl font-black">Add family / emergency contact</h3><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={pid} onChange={e=>setForm({...form,elderly_id:e.target.value})}/>
      <Field label="Name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/>
      <Field label="Relationship" value={form.relationship} onChange={e=>setForm({...form,relationship:e.target.value})}/>
      <Field label="Phone" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/>
      <Field label="Email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/>
      <Field label="Emergency priority (1 = first)" type="number" value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})}/></div>
      {canLinkFamily&&<div className="rounded-xl border border-brand-border bg-brand-canvas/50 p-3.5 space-y-1">
        <Field label="Link to registered family account (optional email)" type="email" placeholder="family-member@example.com" value={form.link_email} onChange={e=>setForm({...form,link_email:e.target.value})}/>
        <p className="text-xs text-brand-muted">Enter the exact email of an existing <b>Family</b> account to grant them access to this elderly profile.</p>
      </div>}
      <button className="btn-primary" disabled={addingContact} onClick={addContact}>{addingContact?'Adding…':'Add contact'}</button></section>}
    <div className="grid lg:grid-cols-2 gap-4">{(contacts.data?.contacts||[]).map(c=><article key={c.id} className="card flex justify-between gap-3">
      <div><b className="text-lg">{c.priority}. {c.name}</b><p className="text-slate-500">{c.relationship} · {c.phone} {c.email&&<>· {c.email}</>}</p>{c.user_id&&<span className="inline-block mt-1 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">Linked app account</span>}</div>
      <button className="btn-light btn-small" onClick={()=>deleteContact(c)}>Delete</button></article>)}</div>
  </div>;
}
function FeedbackPage(){ const {data,error}=useData('/api/feedback'); const reqs=useData('/api/requests');
  return <div className="space-y-5"><h2 className="text-3xl font-black">⭐ Feedback</h2>
  <section className="card"><h3 className="text-xl font-black mb-2">Rate a completed service</h3>
    {(reqs.data?.requests||[]).filter(r=>r.status==='Completed').map(r=><div key={r.id} className="border-b py-3"><b>{r.category}</b> — {r.description}<FeedbackBox requestId={r.id}/></div>)}
    {!(reqs.data?.requests||[]).some(r=>r.status==='Completed')&&<p className="text-slate-500">Feedback opens after a request is Completed.</p>}</section>
  <div className="grid lg:grid-cols-2 gap-4">{(data?.feedback||[]).map(f=><article key={f.id} className="card"><div className="text-2xl">{'★'.repeat(Number(f.rating))}{'☆'.repeat(5-Number(f.rating))}</div><p>{f.comments||'No comments'}</p><p className="text-sm text-slate-400">{new Date(f.created_at).toLocaleString()}</p></article>)}</div>
  {!data?<LoadState error={error}/>:!data.feedback?.length&&<Empty text="No feedback yet."/>}</div>; }

function Admin({user}){
  const cgs=useData('/api/caregivers'); const summary=useData('/api/reports/summary');
  const settings=useData('/api/settings'); const cats=useData('/api/categories');
  const [cat,setCat]=useState(''); const [setting,setSetting]=useState({});
  const s=summary.data?.summary||{};
  async function downloadCsv(){ const res=await fetch('/api/reports/export.csv',{credentials:'same-origin'});
    if(!res.ok){alert('CSV export failed');return;} const blob=await res.blob(); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='smart-elderly-requests.csv'; a.click(); }
  return <div className="space-y-6"><h2 className="text-3xl font-black">{user.role==='admin'?'📊 Reports & Settings':'📊 Operational Reports'}</h2>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4"><Stat icon="👥" label="Users" value={s.users}/><Stat icon="🙋" label="Requests" value={s.requests}/><Stat icon="🚨" label="Active emergencies" value={s.active_emergency_alerts}/><Stat icon="⭐" label="Average rating" value={s.average_rating}/></div>
    <section className="card"><h3 className="text-xl font-black mb-3">Reports &amp; analytics</h3>
      <div className="grid sm:grid-cols-3 gap-4 text-lg"><div><b>Requests by status</b>{Object.entries(s.requests_by_status||{}).map(([k,v])=><div key={k} className="flex justify-between"><span>{k}</span><b>{v}</b></div>)}</div>
      <div><b>Tasks by status</b>{Object.entries(s.tasks_by_status||{}).map(([k,v])=><div key={k} className="flex justify-between"><span>{k}</span><b>{v}</b></div>)}</div>
      <div><b>Transport by status</b>{Object.entries(s.transport_by_status||{}).map(([k,v])=><div key={k} className="flex justify-between"><span>{k}</span><b>{v}</b></div>)}</div></div>
      <button className="btn-primary btn-small mt-4" onClick={downloadCsv}>⬇ Export requests CSV</button></section>
    <section className="card overflow-x-auto"><h3 className="text-xl font-black mb-3">Caregiver roster</h3>
      <table className="w-full text-left min-w-[600px]"><thead><tr className="border-b"><th className="py-2">Caregiver</th><th>Specialization</th><th>Availability</th><th>Status</th></tr></thead><tbody>
      {(cgs.data?.caregivers||[]).map(c=><tr key={c.id} className="border-b"><td className="py-3 font-bold">{c.name}<div className="font-normal text-slate-500">{c.email}</div></td><td>{c.specialization}</td><td><Badge>{c.availability}</Badge></td><td><Badge>{c.status}</Badge></td></tr>)}
      </tbody></table></section>
    {user.role==='admin'&&<section className="card space-y-4"><h3 className="text-xl font-black">Settings &amp; service categories</h3>
      {(settings.data?.settings||[]).map(x=><div key={x.id} className="flex flex-col sm:flex-row gap-2"><b className="sm:w-48">{x.key}</b>
        <input className="input flex-1" value={setting[x.key]??x.value} onChange={e=>setSetting({...setting,[x.key]:e.target.value})}/></div>)}
      <button className="btn-primary btn-small" onClick={async()=>{try{await put('/api/settings',setting);alert('Settings saved.');settings.reload();}catch(e){alert(e.message);}}}>Save settings</button>
      <div className="flex flex-wrap gap-2">{(cats.data?.categories||[]).map(c=><span key={c.id} className="badge bg-primarylight text-primarydark">{c.name}</span>)}</div>
      <div className="flex gap-2"><input className="input" placeholder="New service category" value={cat} onChange={e=>setCat(e.target.value)}/>
      <button className="btn-light" onClick={async()=>{if(!cat.trim())return;try{await post('/api/categories',{name:cat.trim()});setCat('');cats.reload();}catch(e){alert(e.message);}}}>Add category</button></div></section>}
  </div>;
}
function States(){ return <div className="space-y-5"><h2 className="text-3xl font-black">UI States</h2><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
  {['Submitted','Assigned','In Progress','Completed','Cancelled','Active','Resolved'].map(s=><div key={s} className="card"><Badge>{s}</Badge><p className="mt-2 text-slate-500">Status colour used on mobile and desktop.</p></div>)}
  <div className="card"><div className="animate-pulse space-y-3"><div className="h-6 bg-slate-200 rounded"/><div className="h-6 bg-slate-200 rounded w-2/3"/></div><p className="mt-3 font-bold">Loading state</p></div>
  <Empty text="Empty state: no records yet."/></div></div>; }

export default function App(){
  // The session is an httpOnly cookie; the server is the source of truth for who is logged in.
  const [user,setUser]=useState(null); const [checking,setChecking]=useState(true); const [notice,setNotice]=useState('');
  useEffect(()=>{ localStorage.removeItem('se_token'); localStorage.removeItem('se_user');
    CHUNKS.auth.get().catch(()=>{}); // login screen code downloads in parallel with the session check
    // A signed-in user's dashboard code is fetched before the splash is replaced, so the first
    // screen appears complete (same as before splitting) instead of flashing an empty page.
    api('/api/auth/me').then(async d=>{ const c=CHUNKS[d.user?.role==='admin'?'admin':d.user?.role]; if(c) await c.get().catch(()=>{}); setUser(d.user); }).catch(()=>setUser(null)).finally(()=>setChecking(false)); },[]);
  // Background prefetch: on the login screen, every dashboard (so signing in is instant); once
  // signed in, the pages that role can open.
  useEffect(()=>{ if(checking) return; return prefetchWhenIdle(user?(ROLE_CHUNKS[user.role]||[]):DASHBOARD_CHUNKS); },[checking,user?.role]);
  useEffect(()=>{ const f=e=>{ setUser(u=>{ if(u) setNotice(e.detail?.error||'Your session has expired. Please log in again.'); return null; }); };
    addEventListener(SESSION_EXPIRED_EVENT,f); return()=>removeEventListener(SESSION_EXPIRED_EVENT,f); },[]);
  const [route,setRoute]=useState(()=>location.hash.replace('#','')||'dashboard');
  const profilesData=useData(user?'/api/profiles':null,[user?.id]); const profiles=profilesData.data?.profiles||[];
  const notif=useData(user?'/api/notifications':null,[user?.id,route]);
  const notifications=notif.data?.notifications||[];
  const unread=notifications.filter(n=>n.status==='unread').length;
  useEffect(()=>{const f=()=>setRoute(location.hash.replace('#','')||'dashboard');addEventListener('hashchange',f);return()=>removeEventListener('hashchange',f);},[]);
  const go=r=>{location.hash=r;setRoute(r);window.scrollTo(0,0);};
  if(checking) return <Splash/>;
  if(!user) return <Suspense fallback={<Splash/>}><AuthPage key={notice} notice={notice} onLogin={u=>{setNotice('');setUser(u);go('dashboard');}}/></Suspense>;

  const allNavGroups=[
    {
      label:'Overview',
      items:[
        {id:'dashboard',icon:'home',label:'Dashboard',roles:['elderly','family','caregiver','coordinator','admin']},
        {id:'notifications',icon:'bell',label:'Alerts & Updates',roles:['elderly','family','caregiver','coordinator','admin']},
      ],
    },
    {
      label:'Care Services',
      items:[
        {id:'requests',icon:'requests',label:'Requests',roles:['elderly','family','coordinator','admin']},
        {id:'tasks',icon:'tasks',label:'Care Tasks',roles:['caregiver','coordinator','admin']},
        {id:'medications',icon:'pill',label:'Medications',roles:['elderly','family','coordinator','admin']},
        {id:'appointments',icon:'calendar',label:'Appointments',roles:['elderly','family','caregiver','coordinator','admin']},
        {id:'transport',icon:'car',label:'Transport',roles:['elderly','family','coordinator','admin']},
        {id:'emergency',icon:'siren',label:'Emergency',roles:['elderly','family','caregiver','coordinator','admin']},
      ],
    },
    {
      label:'Account',
      items:[
        {id:'profile',icon:'user',label:user.role==='caregiver'?'My Profile':'Profile & Contacts',roles:['elderly','family','caregiver','admin','coordinator']},
        {id:'feedback',icon:'star',label:'Feedback',roles:['elderly','family','coordinator','admin']},
        {id:'complaints',icon:'messageSquare',label:user.role==='elderly'||user.role==='family'?'Complaint Box':'Complaints',roles:['elderly','family','coordinator','admin']},
      ],
    },
    {
      label:'Operations & Reports',
      items:[
        {id:'analytics',icon:'activity',label:'Analytics & Exports',roles:['coordinator','admin']},
        {id:'admin',icon:'chart',label:user.role==='admin'?'Reports & Settings':'Reports',roles:['coordinator','admin']},
      ],
    },
    {
      label:'Administration',
      items:[
        {id:'users',icon:'users',label:user.role==='coordinator'?'Users & Approvals':'Users & Roles',roles:['admin','coordinator']},
        {id:'audit',icon:'fileText',label:'Audit Log',roles:['admin']},
        {id:'states',icon:'palette',label:'UI States',roles:['elderly','family','caregiver','coordinator','admin']},
      ],
    },
  ];

  const navGroups=allNavGroups
    .map(g=>({...g,items:g.items.filter(item=>item.roles.includes(user.role))}))
    .filter(g=>g.items.length>0);
  const nav=navGroups.flatMap(g=>g.items);
  const canOpenProfile=nav.some(n=>n.id==='profile');

  const mobileTabsByRole={
    elderly:[
      {id:'dashboard',icon:'home',label:'Home'},
      {id:'requests',icon:'requests',label:'Help'},
      {id:'medications',icon:'pill',label:'Meds'},
      {id:'emergency',icon:'siren',label:'SOS'},
      {id:'more',icon:'menu',label:'Menu'},
    ],
    family:[
      {id:'dashboard',icon:'home',label:'Home'},
      {id:'requests',icon:'requests',label:'Requests'},
      {id:'medications',icon:'pill',label:'Meds'},
      {id:'notifications',icon:'bell',label:'Alerts'},
      {id:'more',icon:'menu',label:'Menu'},
    ],
    caregiver:[
      {id:'dashboard',icon:'home',label:'Home'},
      {id:'tasks',icon:'tasks',label:'Tasks'},
      {id:'emergency',icon:'siren',label:'Alerts'},
      {id:'notifications',icon:'bell',label:'Updates'},
      {id:'more',icon:'menu',label:'Menu'},
    ],
    coordinator:[
      {id:'dashboard',icon:'home',label:'Overview'},
      {id:'requests',icon:'requests',label:'Requests'},
      {id:'tasks',icon:'tasks',label:'Tasks'},
      {id:'emergency',icon:'siren',label:'Alerts'},
      {id:'more',icon:'menu',label:'Menu'},
    ],
    admin:[
      {id:'dashboard',icon:'home',label:'Overview'},
      {id:'users',icon:'users',label:'Users'},
      {id:'audit',icon:'fileText',label:'Audit'},
      {id:'admin',icon:'chart',label:'Reports'},
      {id:'more',icon:'menu',label:'Menu'},
    ],
  };
  const mobileTabs=(mobileTabsByRole[user.role]||mobileTabsByRole.elderly).filter(t=>t.id==='more'||nav.some(n=>n.id===t.id));

  const dashboardTitleByRole={
    elderly:'My Care Home',
    family:'Family Care Dashboard',
    caregiver:'Caregiver Dashboard',
    coordinator:'Coordinator Operations',
    admin:'Administrator Dashboard',
  };
  const currentNav=nav.find(n=>n.id===route);
  const pageTitle=route==='dashboard'?(dashboardTitleByRole[user.role]||'Dashboard'):route==='more'?'Menu':(currentNav?.label||'Page');

  async function logout(){try{await post('/api/auth/logout');}catch{} setNotice('');setUser(null);}
  async function markAllRead(){try{await post('/api/notifications/read-all');notif.reload();}catch{}}

  // Navigation only hides pages; the backend enforces every permission.
  const allowedRoute=route==='more'||route==='dashboard'||nav.some(n=>n.id===route);
  const dashboardView =
    user.role==='elderly'?<ElderlyDashboard user={user} go={go} profiles={profiles} onNotificationsChanged={notif.reload}/>
    :user.role==='family'?<FamilyDashboard user={user} go={go} profiles={profiles} onNotificationsChanged={notif.reload}/>
    :user.role==='caregiver'?<CaregiverDashboard user={user} go={go}/>
    :user.role==='coordinator'?<CoordinatorDashboard user={user} go={go}/>
    :<AdminDashboard user={user} go={go}/>;

  const page = !allowedRoute?<div className="card text-center py-10"><h2 className="text-2xl font-black text-brand-forest">Page not available</h2><p className="text-brand-muted mt-2">Your account ({user.role}) does not have access to this page.</p><button className="btn-primary btn-small mt-4" onClick={()=>go('dashboard')}>Go to dashboard</button></div>
    :route==='requests'?<Requests user={user} profiles={profiles}/>
    :route==='tasks'?<Tasks user={user}/>
    :route==='medications'?<Medications profiles={profiles}/>
    :route==='appointments'?<Appointments user={user} profiles={profiles}/>
    :route==='emergency'?<EmergencyCenter user={user} profiles={profiles}/>
    :route==='transport'?<Transport user={user} profiles={profiles}/>
    :route==='notifications'?<NotificationsCenter user={user} onChanged={notif.reload}/>
    :route==='profile'?<Profile user={user} profiles={profiles} reloadProfiles={profilesData.reload} onUserChange={u=>setUser(cur=>cur&&cur.id===u.id?{...cur,...u}:cur)}/>
    :route==='feedback'?<FeedbackPage/>
    :(route==='complaints'||route==='complaint-box')&&(user.role==='elderly'||user.role==='family')?<ComplaintBox user={user} go={go} profiles={profiles} onNotificationsChanged={notif.reload}/>
    :(route==='complaints'||route==='complaint-box')&&(user.role==='coordinator'||user.role==='admin')?<ComplaintManagement user={user}/>
    :route==='analytics'?<AnalyticsReports user={user}/>
    :route==='admin'?<Admin user={user}/>
    :route==='users'?<UserManagement user={user}/>
    :route==='audit'?<AuditLog/>
    :route==='states'?<States/>
    :route==='more'?<div className="space-y-3"><h2 className="text-2xl font-extrabold text-brand-forest">All Pages</h2><div className="grid sm:grid-cols-2 gap-3">{nav.map(item=><button key={item.id} onClick={()=>go(item.id)} className="card w-full text-left text-base font-bold text-brand-forest hover:border-primary transition-colors">{item.label}</button>)}</div></div>
    :dashboardView;

  return (
    <DashboardShell
      user={user}
      route={route}
      go={go}
      navGroups={navGroups}
      mobileTabs={mobileTabs}
      notifications={notifications}
      unreadCount={unread}
      onMarkAllRead={markAllRead}
      onLogout={logout}
      pageTitle={pageTitle}
      canOpenProfile={canOpenProfile}
    >
      {profilesData.error&&<div className="card mb-4 border-red-200 bg-red-50 text-red-800 font-semibold" role="alert">{profilesData.error}</div>}
      <Suspense fallback={<LoadState/>}>{page}</Suspense>
    </DashboardShell>
  );
}
