import React, { useEffect, useMemo, useState } from 'react';
import { api, post, put, patch, del, SESSION_EXPIRED_EVENT } from './api.js';
import { Badge, Field, useData, LoadState, Empty, Stat } from './ui.jsx';
import { AdminDashboard, UserManagement, AuditLog } from './admin.jsx';


function Auth({onLogin,notice=''}){
  const [mode,setMode]=useState('welcome'); const [form,setForm]=useState({name:'',email:'',phone:'',password:'',role:'elderly',address:'',specialization:''});
  const [msg,setMsg]=useState(notice); const [code,setCode]=useState('');
  const [needsAdmin,setNeedsAdmin]=useState(false);
  useEffect(()=>{ api('/api/auth/setup-status').then(d=>setNeedsAdmin(!!d.needs_admin)).catch(()=>{}); },[mode]);
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  async function login(email=form.email,password=form.password){ try{ const d=await post('/api/auth/login',{email,password}); onLogin(d.user);}catch(e){setMsg(e.message);} }
  async function register(){ try{ const d=await post('/api/auth/register',form); setMsg(d.message); setMode('login'); }catch(e){setMsg(e.message);} }
  async function forgot(){ try{ const d=await post('/api/auth/forgot-password',{email:form.email}); setMsg(d.message);}catch(e){setMsg(e.message);} }
  async function reset(){ try{ const d=await post('/api/auth/reset-password',{email:form.email,reset_code:code,password:form.password}); setMsg(d.message); setMode('login');}catch(e){setMsg(e.message);} }
  return <div className="min-h-screen bg-gradient-to-br from-primarydark via-primary to-emerald-500 flex items-center justify-center p-4">
    <div className="w-full max-w-xl bg-white rounded-3xl shadow-2xl p-6 sm:p-10">
      <div className="text-center mb-6"><div className="text-5xl mb-2">💚</div><h1 className="text-3xl sm:text-4xl font-black text-primarydark">CareConnect</h1>
      <p className="text-lg text-slate-600 mt-2">Smart Elderly Assistance &amp; Care Management System</p></div>
      {msg&&<div className="mb-4 rounded-xl bg-amber-50 border border-amber-300 p-4 font-semibold">{msg}</div>}
      {mode==='welcome'&&<div className="space-y-4"><p className="text-lg text-center">Daily help, medicine reminders, appointments, transport and emergency SOS — elderly, family and caregivers in one place.</p>
        <button className="btn-primary w-full text-lg" onClick={()=>setMode('login')}>Log in</button>
        <button className="btn-light w-full text-lg" onClick={()=>setMode('register')}>Create account</button></div>}
      {mode==='login'&&<div className="space-y-4">
        <Field label="Email" type="email" value={form.email} onChange={e=>set('email',e.target.value)} placeholder="you@example.com"/>
        <Field label="Password" type="password" value={form.password} onChange={e=>set('password',e.target.value)}/>
        <button className="btn-primary w-full text-lg" onClick={()=>login()}>Log in</button>
        <div className="flex justify-between"><button className="font-bold text-primary" onClick={()=>setMode('forgot')}>Forgot password?</button><button className="font-bold text-primary" onClick={()=>setMode('register')}>Register</button></div></div>}
      {mode==='register'&&<div className="space-y-4">
        <Field label="Full name" value={form.name} onChange={e=>set('name',e.target.value)}/>
        <Field label="Email" type="email" value={form.email} onChange={e=>set('email',e.target.value)}/>
        <Field label="Phone" value={form.phone} onChange={e=>set('phone',e.target.value)}/>
        <Field label="Password" type="password" value={form.password} onChange={e=>set('password',e.target.value)}/>
        <Field label="I am a" options={['elderly','family','caregiver',...(needsAdmin?[{value:'admin',label:'admin (first account setup)'}]:[])]} value={form.role} onChange={e=>set('role',e.target.value)}/>
        {needsAdmin&&form.role==='admin'&&<p className="text-sm text-slate-500">No admin exists yet, so this first admin account can be created here. After that, new admins and coordinators are assigned from User management.</p>}
        {form.role==='elderly'&&<Field label="Home address" value={form.address} onChange={e=>set('address',e.target.value)}/>}
        {form.role==='caregiver'&&<><Field label="Specialization" value={form.specialization} onChange={e=>set('specialization',e.target.value)}/><p className="text-sm text-slate-500">Caregiver accounts need admin approval before login.</p></>}
        <button className="btn-primary w-full text-lg" onClick={register}>Register</button>
        <button className="font-bold text-primary" onClick={()=>setMode('login')}>Already have an account? Log in</button></div>}
      {mode==='forgot'&&<div className="space-y-4">
        <Field label="Email" type="email" value={form.email} onChange={e=>set('email',e.target.value)}/>
        <button className="btn-light w-full" onClick={forgot}>Request password reset</button>
        <p className="text-sm text-slate-500">Your admin will be notified and will give you a one-time reset code. Enter it below.</p>
        <Field label="Reset code from admin" value={code} onChange={e=>setCode(e.target.value)}/>
        <Field label="New password (at least 8 characters)" type="password" value={form.password} onChange={e=>set('password',e.target.value)}/>
        <button className="btn-primary w-full" onClick={reset}>Reset password</button>
        <button className="font-bold text-primary" onClick={()=>setMode('login')}>Back to login</button></div>}
    </div></div>;
}

function Dashboard({user,go,profiles}){
  const summary=useData('/api/reports/summary'); const reminders=useData('/api/reminders'); const reqs=useData('/api/requests'); const alerts=useData('/api/emergency');
  const s=summary.data?.summary||{};
  async function sos(){ const pid=profiles[0]?.id; if(!pid)return alert('No elderly profile found for SOS.'); if(!confirm('Send emergency SOS now?'))return;
    try{ await post('/api/emergency',{elderly_id:pid,alert_type:'SOS',description:'Emergency help requested from SOS button.'}); alert('SOS sent. Family, caregiver and coordinator have been notified in the app.'); alerts.reload(); }catch(e){alert(e.message);} }
  return <div className="space-y-5">
    <div className="card bg-gradient-to-r from-primarydark to-primary text-white"><h2 className="text-2xl sm:text-3xl font-black">Assalam-o-Alaikum, {user.name}</h2>
    <p className="mt-1 text-emerald-50 capitalize">You are logged in as {user.role}. {user.role==='elderly'?'Press SOS in an emergency, or request daily help below.':'Here is today\'s care overview.'}</p></div>
    {(user.role==='elderly'||user.role==='family')&&<button onClick={sos} className="w-full rounded-3xl bg-danger text-white font-black text-3xl sm:text-4xl shadow-xl hover:brightness-95" style={{minHeight:110}}>🆘 SOS — Emergency Help</button>}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <Stat icon="🙋" label="Assistance requests" value={s.requests}/><Stat icon="✅" label="Care tasks" value={s.tasks}/>
      <Stat icon="💊" label="Medications" value={s.medications}/><Stat icon="🚨" label="Active emergencies" value={s.active_emergency_alerts}/>
    </div>
    <div className="grid lg:grid-cols-2 gap-5">
      <section className="card"><h3 className="text-xl font-black mb-3">Today's reminders</h3>
        {(reminders.data?.reminders||[]).slice(0,6).map((r,i)=><div key={i} className="flex justify-between gap-3 border-b py-3"><div><b>{r.title}</b><div className="text-slate-500">{r.detail}</div></div><Badge>{r.type}</Badge></div>)}
        {!reminders.data?.reminders?.length&&<p className="text-slate-500">No reminders.</p>}
        {(user.role==='coordinator'||user.role==='admin')&&<button className="btn-light btn-small mt-4" onClick={async()=>{try{const d=await post('/api/scheduler/run');alert(`${d.message}. Created ${d.created} notification(s).`);}catch(e){alert(e.message);}}}>Run reminder scheduler</button>}</section>
      <section className="card"><h3 className="text-xl font-black mb-3">Recent requests</h3>
        {(reqs.data?.requests||[]).slice(0,5).map(r=><div key={r.id} className="flex justify-between gap-3 border-b py-3"><div><b>{r.category}</b><div className="text-slate-500">{r.description}</div></div><Badge>{r.status}</Badge></div>)}
        {!reqs.data?.requests?.length&&<p className="text-slate-500">No requests yet.</p>}
        <button className="btn-primary btn-small mt-4" onClick={()=>go('requests')}>Open requests</button></section>
    </div></div>;
}

function Requests({user,profiles}){
  const {data,error,reload}=useData('/api/requests'); const cats=useData('/api/categories'); const cgs=useData('/api/caregivers');
  const [form,setForm]=useState({elderly_id:'',category:'Shopping',description:'',priority:'normal'}); const [assign,setAssign]=useState({});
  const pid=form.elderly_id||profiles[0]?.id||'';
  async function create(){ try{await post('/api/requests',{...form,elderly_id:pid}); setForm(f=>({...f,description:''})); reload();}catch(e){alert(e.message);} }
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
    {user.role==='caregiver'&&<Availability/>}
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
function Availability(){ const [v,setV]=useState('available'); return <section className="card flex flex-col sm:flex-row gap-3 sm:items-end"><div className="flex-1"><Field label="My availability" options={['available','busy','offline']} value={v} onChange={e=>setV(e.target.value)}/></div>
  <button className="btn-primary" onClick={async()=>{try{await patch('/api/caregivers/me/availability',{availability:v});alert('Availability updated.');}catch(e){alert(e.message);}}}>Save availability</button></section>; }

function Medications({profiles}){
  const {data,error,reload}=useData('/api/medications'); const [form,setForm]=useState({elderly_id:'',name:'',dosage:'',schedule_time:'08:00',frequency:'Daily'});
  const pid=form.elderly_id||profiles[0]?.id||'';
  async function create(){try{await post('/api/medications',{...form,elderly_id:pid});setForm(f=>({...f,name:'',dosage:''}));reload();}catch(e){alert(e.message);}}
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
      <button className="btn-light btn-small" onClick={async()=>{const t=prompt('New reminder time (HH:MM)',m.schedule_time);if(t){await put(`/api/medications/${m.id}`,{schedule_time:t});reload();}}}>Edit time</button>
      <button className="btn-light btn-small" onClick={async()=>{if(confirm('Delete this medication?')){await del(`/api/medications/${m.id}`);reload();}}}>Delete</button></div></article>)}</div>
    {!data?<LoadState error={error}/>:!data.medications?.length&&<Empty text="No medications yet."/>}</div>;
}
function Appointments({profiles}){
  const {data,error,reload}=useData('/api/appointments');
  const [form,setForm]=useState({elderly_id:'',provider:'',location:'',appointment_date:'',appointment_time:'10:00',reason:''}); const pid=form.elderly_id||profiles[0]?.id||'';
  async function create(){try{await post('/api/appointments',{...form,elderly_id:pid});reload();}catch(e){alert(e.message);}}
  return <div className="space-y-5"><h2 className="text-3xl font-black">📅 Appointments</h2>
    <section className="card space-y-4"><h3 className="text-xl font-black">Book appointment</h3><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={pid} onChange={e=>setForm({...form,elderly_id:e.target.value})}/>
      <Field label="Doctor / provider" value={form.provider} onChange={e=>setForm({...form,provider:e.target.value})}/>
      <Field label="Location" value={form.location} onChange={e=>setForm({...form,location:e.target.value})}/>
      <Field label="Date" type="date" value={form.appointment_date} onChange={e=>setForm({...form,appointment_date:e.target.value})}/>
      <Field label="Time" type="time" value={form.appointment_time} onChange={e=>setForm({...form,appointment_time:e.target.value})}/>
      <Field label="Reason" value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></div>
      <button className="btn-primary" onClick={create}>Book appointment</button></section>
    <div className="grid lg:grid-cols-2 gap-4">{(data?.appointments||[]).map(a=><article key={a.id} className="card space-y-2">
      <div className="flex justify-between"><h3 className="text-xl font-black">{a.provider}</h3><Badge>{a.status}</Badge></div>
      <p className="text-lg">📅 {a.appointment_date} at {a.appointment_time}</p><p className="text-slate-500">{a.location} · {a.reason}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn-light btn-small" onClick={async()=>{const d=prompt('New date YYYY-MM-DD',a.appointment_date);const t=prompt('New time HH:MM',a.appointment_time);if(d&&t){await patch(`/api/appointments/${a.id}/status`,{status:'Rescheduled',appointment_date:d,appointment_time:t});reload();}}}>Reschedule</button>
        {a.status!=='Cancelled'&&<button className="btn-light btn-small" onClick={async()=>{await patch(`/api/appointments/${a.id}/status`,{status:'Cancelled'});reload();}}>Cancel</button>}
        {a.status!=='Completed'&&a.status!=='Cancelled'&&<button className="btn-primary btn-small" onClick={async()=>{await patch(`/api/appointments/${a.id}/status`,{status:'Completed'});reload();}}>Mark completed</button>}
      </div></article>)}</div>{!data?<LoadState error={error}/>:!data.appointments?.length&&<Empty text="No appointments yet."/>}</div>;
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
function Transport({user,profiles}){
  const {data,error,reload}=useData('/api/transport');
  const [form,setForm]=useState({elderly_id:'',destination:'',pickup_location:'Home',travel_date:'',travel_time:'09:00',notes:''}); const pid=form.elderly_id||profiles[0]?.id||'';
  async function create(){try{await post('/api/transport',{...form,elderly_id:pid});reload();}catch(e){alert(e.message);}}
  return <div className="space-y-5"><h2 className="text-3xl font-black">🚗 Transportation &amp; My Trips</h2>
    {(user.role==='elderly'||user.role==='family')&&<section className="card space-y-4"><h3 className="text-xl font-black">Request transport</h3><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={pid} onChange={e=>setForm({...form,elderly_id:e.target.value})}/>
      <Field label="Destination" value={form.destination} onChange={e=>setForm({...form,destination:e.target.value})}/>
      <Field label="Pickup location" value={form.pickup_location} onChange={e=>setForm({...form,pickup_location:e.target.value})}/>
      <Field label="Date" type="date" value={form.travel_date} onChange={e=>setForm({...form,travel_date:e.target.value})}/>
      <Field label="Time" type="time" value={form.travel_time} onChange={e=>setForm({...form,travel_time:e.target.value})}/>
      <Field label="Notes" value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})}/></div>
      <button className="btn-primary" onClick={create}>Submit transport request</button></section>}
    <div className="grid lg:grid-cols-2 gap-4">{(data?.trips||[]).map(t=><article key={t.id} className="card space-y-2">
      <div className="flex justify-between"><h3 className="text-xl font-black">{t.destination}</h3><Badge>{t.status}</Badge></div>
      <p>From {t.pickup_location} · {t.travel_date} at {t.travel_time}</p><p className="text-slate-500">Elderly: {t.elderly_name} {t.assigned_provider&&<>· Provider: <b>{t.assigned_provider}</b></>} {t.notes&&<>· {t.notes}</>}</p>
      {(user.role==='coordinator'||user.role==='admin')&&<div className="flex flex-wrap gap-2">
        <button className="btn-primary btn-small" onClick={async()=>{const p=prompt('Transport provider / driver name');if(p){await patch(`/api/transport/${t.id}`,{assigned_provider:p,status:'Assigned'});reload();}}}>Assign provider</button>
        <button className="btn-light btn-small" onClick={async()=>{await patch(`/api/transport/${t.id}`,{status:'In Progress'});reload();}}>Start trip</button>
        <button className="btn-light btn-small" onClick={async()=>{await patch(`/api/transport/${t.id}`,{status:'Completed'});reload();}}>Complete</button>
        <button className="btn-light btn-small" onClick={async()=>{await patch(`/api/transport/${t.id}`,{status:'Cancelled'});reload();}}>Cancel</button></div>}
    </article>)}</div>{!data?<LoadState error={error}/>:!data.trips?.length&&<Empty text="No transport requests yet."/>}</div>;
}

function Notifications(){
  const {data,error,reload}=useData('/api/notifications'); const prefs=useData('/api/notification-preferences');
  const p=prefs.data?.preferences||{};
  async function toggle(k){ await put('/api/notification-preferences',{[k]:p[k]==='true'?'false':'true'}); prefs.reload(); }
  return <div className="space-y-5"><div className="flex flex-wrap justify-between gap-3"><h2 className="text-3xl font-black">🔔 Notifications</h2>
    <button className="btn-light btn-small" onClick={async()=>{await post('/api/notifications/read-all');reload();}}>Mark all read</button></div>
    <section className="card"><h3 className="text-xl font-black mb-3">Notification preferences</h3><div className="grid sm:grid-cols-2 gap-3">
      {[['request_updates','Request updates'],['medication_reminders','Medication reminders'],['appointment_reminders','Appointment reminders'],['emergency_alerts','Emergency alerts'],['transport_updates','Transport updates']].map(([k,label])=>
      <label key={k} className="flex items-center gap-3 text-lg font-semibold"><input type="checkbox" className="w-6 h-6 accent-emerald-700" checked={p[k]==='true'} onChange={()=>toggle(k)}/>{label}</label>)}
    </div></section>
    <div className="space-y-3">{(data?.notifications||[]).map(n=><article key={n.id} className={`card flex justify-between gap-3 ${n.status==='unread'?'border-l-8 border-l-accent':''}`}>
      <div><b className="text-lg">{n.title}</b><p>{n.message}</p><p className="text-sm text-slate-400">{new Date(n.created_at).toLocaleString()} · {n.type}</p></div>
      <div className="text-right space-y-2"><Badge>{n.status}</Badge>{n.status==='unread'&&<button className="btn-light btn-small block" onClick={async()=>{await patch(`/api/notifications/${n.id}/read`);reload();}}>Mark read</button>}</div></article>)}</div>
    {!data?<LoadState error={error}/>:!data.notifications?.length&&<Empty text="No notifications."/>}</div>;
}
function Profile({user,profiles,reloadProfiles}){
  const contacts=useData('/api/contacts'); const [form,setForm]=useState({elderly_id:'',name:'',relationship:'',phone:'',email:'',priority:'1',is_emergency_contact:'true'});
  const pid=form.elderly_id||profiles[0]?.id||''; const [edit,setEdit]=useState({});
  return <div className="space-y-5"><h2 className="text-3xl font-black">👤 Profile &amp; Emergency Contacts</h2>
    <div className="grid lg:grid-cols-2 gap-4">{profiles.map(p=><article key={p.id} className="card space-y-3">
      <h3 className="text-2xl font-black">{p.name}</h3><p className="text-slate-500">{p.email} · {p.phone} {p.blood_group&&<>· Blood {p.blood_group}</>}</p>
      <Field label="Address" value={edit[p.id]?.address??p.address??''} onChange={e=>setEdit({...edit,[p.id]:{...edit[p.id],address:e.target.value}})}/>
      <Field label="Assistance requirements" textarea value={edit[p.id]?.assistance_requirements??p.assistance_requirements??''} onChange={e=>setEdit({...edit,[p.id]:{...edit[p.id],assistance_requirements:e.target.value}})}/>
      <Field label="Emergency notes" textarea value={edit[p.id]?.emergency_notes??p.emergency_notes??''} onChange={e=>setEdit({...edit,[p.id]:{...edit[p.id],emergency_notes:e.target.value}})}/>
      <button className="btn-primary btn-small" onClick={async()=>{await put(`/api/profiles/${p.id}`,edit[p.id]||{});alert('Profile saved.');reloadProfiles();}}>Save profile</button></article>)}</div>
    {!profiles.length&&<Empty text="No elderly profile linked to this account."/>}
    <section className="card space-y-4"><h3 className="text-xl font-black">Add family / emergency contact</h3><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <Field label="Elderly person" options={profiles.map(p=>({value:p.id,label:p.name||p.id}))} value={pid} onChange={e=>setForm({...form,elderly_id:e.target.value})}/>
      <Field label="Name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/>
      <Field label="Relationship" value={form.relationship} onChange={e=>setForm({...form,relationship:e.target.value})}/>
      <Field label="Phone" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/>
      <Field label="Email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/>
      <Field label="Emergency priority (1 = first)" type="number" value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})}/></div>
      <button className="btn-primary" onClick={async()=>{try{await post('/api/contacts',{...form,elderly_id:pid});contacts.reload();}catch(e){alert(e.message);}}}>Add contact</button></section>
    <div className="grid lg:grid-cols-2 gap-4">{(contacts.data?.contacts||[]).map(c=><article key={c.id} className="card flex justify-between gap-3">
      <div><b className="text-lg">{c.priority}. {c.name}</b><p className="text-slate-500">{c.relationship} · {c.phone} {c.email&&<>· {c.email}</>}</p></div>
      <button className="btn-light btn-small" onClick={async()=>{if(confirm('Delete contact?')){await del(`/api/contacts/${c.id}`);contacts.reload();}}}>Delete</button></article>)}</div>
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
  return <div className="space-y-6"><h2 className="text-3xl font-black">📊 Reports &amp; Settings</h2>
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
      <button className="btn-primary btn-small" onClick={async()=>{await put('/api/settings',setting);alert('Settings saved.');settings.reload();}}>Save settings</button>
      <div className="flex flex-wrap gap-2">{(cats.data?.categories||[]).map(c=><span key={c.id} className="badge bg-primarylight text-primarydark">{c.name}</span>)}</div>
      <div className="flex gap-2"><input className="input" placeholder="New service category" value={cat} onChange={e=>setCat(e.target.value)}/>
      <button className="btn-light" onClick={async()=>{await post('/api/categories',{name:cat});setCat('');cats.reload();}}>Add category</button></div></section>}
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
    api('/api/auth/me').then(d=>setUser(d.user)).catch(()=>setUser(null)).finally(()=>setChecking(false)); },[]);
  useEffect(()=>{ const f=e=>{ setUser(u=>{ if(u) setNotice(e.detail?.error||'Your session has expired. Please log in again.'); return null; }); };
    addEventListener(SESSION_EXPIRED_EVENT,f); return()=>removeEventListener(SESSION_EXPIRED_EVENT,f); },[]);
  const [route,setRoute]=useState(()=>location.hash.replace('#','')||'dashboard');
  const profilesData=useData(user?'/api/profiles':null,[user?.id]); const profiles=profilesData.data?.profiles||[];
  const notif=useData(user?'/api/notifications':null,[user?.id,route]); const unread=(notif.data?.notifications||[]).filter(n=>n.status==='unread').length;
  useEffect(()=>{const f=()=>setRoute(location.hash.replace('#','')||'dashboard');addEventListener('hashchange',f);return()=>removeEventListener('hashchange',f);},[]);
  const go=r=>{location.hash=r;setRoute(r);window.scrollTo(0,0);};
  if(checking) return <div className="min-h-screen flex items-center justify-center text-xl text-slate-500" aria-busy="true">Loading CareConnect…</div>;
  if(!user) return <Auth key={notice} notice={notice} onLogin={u=>{setNotice('');setUser(u);go('dashboard');}}/>;
  const allNav=[
    ['dashboard','🏠','Home / Dashboard',['elderly','family','caregiver','coordinator','admin']],
    ['requests','🙋','Requests',['elderly','family','coordinator','admin']],
    ['tasks','✅','Care Tasks',['caregiver','coordinator','admin']],
    ['medications','💊','Medications',['elderly','family','coordinator','admin']],
    ['appointments','📅','Appointments',['elderly','family','coordinator','admin']],
    ['emergency','🚨','Emergency',['elderly','family','caregiver','coordinator','admin']],
    ['transport','🚗','Transport',['elderly','family','coordinator','admin']],
    ['notifications','🔔',`Alerts${unread?` (${unread})`:''}`,['elderly','family','caregiver','coordinator','admin']],
    ['profile','👤','Profile & Contacts',['elderly','family','admin','coordinator']],
    ['feedback','⭐','Feedback',['elderly','family','coordinator','admin']],
    ['users','👥','Users',['coordinator','admin']],
    ['audit','🧾','Audit Log',['coordinator','admin']],
    ['admin','📊','Reports & Settings',['coordinator','admin']],
    ['states','🎨','UI States',['elderly','family','caregiver','coordinator','admin']],
  ];
  const nav=allNav.filter(n=>n[3].includes(user.role));
  const staff=user.role==='admin'||user.role==='coordinator';
  const mobileTabs=[['dashboard','🏠','Home'],['requests','🙋','Requests'],staff?['users','👥','Users']:['medications','💊','Meds'],['notifications','🔔','Alerts'],['more','☰','More']].filter(t=>t[0]==='more'||nav.some(n=>n[0]===t[0]));
  async function logout(){try{await post('/api/auth/logout');}catch{} setNotice('');setUser(null);}
  // Navigation only hides pages; the backend enforces every permission.
  const allowedRoute=route==='more'||route==='dashboard'||nav.some(n=>n[0]===route);
  const page = !allowedRoute?<div className="card text-center py-10"><h2 className="text-2xl font-black">Page not available</h2><p className="text-slate-500 mt-2">Your account ({user.role}) does not have access to this page.</p><button className="btn-primary btn-small mt-4" onClick={()=>go('dashboard')}>Go to dashboard</button></div>
    :route==='requests'?<Requests user={user} profiles={profiles}/>
    :route==='tasks'?<Tasks user={user}/>
    :route==='medications'?<Medications profiles={profiles}/>
    :route==='appointments'?<Appointments profiles={profiles}/>
    :route==='emergency'?<Emergency user={user} profiles={profiles}/>
    :route==='transport'?<Transport user={user} profiles={profiles}/>
    :route==='notifications'?<Notifications/>
    :route==='profile'?<Profile user={user} profiles={profiles} reloadProfiles={profilesData.reload}/>
    :route==='feedback'?<FeedbackPage/>
    :route==='admin'?<Admin user={user}/>
    :route==='users'?<UserManagement user={user}/>
    :route==='audit'?<AuditLog/>
    :route==='states'?<States/>
    :route==='more'?<div className="space-y-3"><h2 className="text-3xl font-black">More</h2>{nav.map(([r,icon,label])=><button key={r} onClick={()=>go(r)} className="card w-full text-left text-lg font-bold">{icon} {label}</button>)}</div>
    :(user.role==='admin'||user.role==='coordinator')?<AdminDashboard user={user} go={go}/>
    :<Dashboard user={user} go={go} profiles={profiles}/>;
  return <div className="min-h-screen lg:flex">
    <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:min-h-screen bg-primarydark text-white p-5 sticky top-0 h-screen overflow-y-auto">
      <div className="text-3xl font-black">💚 CareConnect</div><p className="text-emerald-100 mt-1 mb-6">Smart Elderly System</p>
      <nav className="space-y-2 flex-1">{nav.map(([r,icon,label])=><button key={r} onClick={()=>go(r)} className={`w-full text-left rounded-xl px-4 font-bold ${route===r?'bg-white text-primarydark':'hover:bg-white/10'}`} style={{minHeight:52}}>{icon} {label}</button>)}</nav>
      <div className="border-t border-white/20 pt-4 mt-4"><b>{user.name}</b><div className="capitalize text-emerald-100">{user.role}</div>
      <button onClick={logout} className="btn-accent w-full mt-3">Log out</button></div></aside>
    <div className="flex-1 min-w-0">
      <header className="lg:hidden bg-primarydark text-white p-4 flex justify-between items-center sticky top-0 z-20"><div><b className="text-xl">💚 CareConnect</b><div className="text-sm capitalize">{user.name} · {user.role}</div></div>
      <button onClick={logout} className="btn-accent btn-small">Log out</button></header>
      <header className="hidden lg:flex bg-white border-b px-8 py-4 justify-between items-center sticky top-0 z-20"><b className="text-lg capitalize">{route.replace('-',' ')}</b><span className="text-slate-500">{user.email}</span></header>
      <main className="p-4 sm:p-6 lg:p-8 pb-28 lg:pb-8 max-w-7xl mx-auto">{profilesData.error&&<div className="card mb-4 text-red-700 font-bold">{profilesData.error}</div>}{page}</main>
    </div>
    <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t shadow-2xl z-30 grid" style={{gridTemplateColumns:`repeat(${mobileTabs.length},1fr)`}}>
      {mobileTabs.map(([r,icon,label])=><button key={r} onClick={()=>go(r)} className={`py-2 font-bold ${route===r?'text-primary':'text-slate-500'}`} style={{minHeight:64}}><div className="text-2xl">{icon}</div><div className="text-sm">{label}</div></button>)}
    </nav></div>;
}
