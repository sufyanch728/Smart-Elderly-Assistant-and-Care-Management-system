// Admin area: dashboard, user management and audit log. Every number comes from the API;
// every permission is enforced by the backend (the UI only hides controls a role cannot use).
import React, { useEffect, useRef, useState } from 'react';
import { api, post, patch } from './api.js';
import { Badge, Field, useData, Skeleton, SkeletonRows, ErrorState, Modal, ConfirmDialog, useToast, Pagination, fmtDate, fmtDateTime, timeAgo } from './ui.jsx';
import { Icon } from './components/Icons.jsx';
import { Avatar, AvatarEditor } from './components/Avatar.jsx';
import { AppointmentReminders } from './components/AppointmentReminders.jsx';
import { addDays, nowInAppZone, splitAppointments } from './time.js';
import {
  ActiveEmergencyBanner,
  ColumnChart,
  DonutChart,
  EmptyState,
  GreetingBanner,
  HBarChart,
  KpiCard,
  SectionCard,
  TextActionLink,
  fmtLocalDateTime,
  greetingForHour,
  useLocalNow,
} from './components/DashboardShared.jsx';

const ROLES=['admin','coordinator','caregiver','family','elderly'];
const ROLE_LABEL={admin:'Admin',coordinator:'Coordinator',caregiver:'Caregiver',family:'Family',elderly:'Elderly'};
const ROLE_COLORS={admin:'#18332f',coordinator:'#e6a229',caregiver:'#087f68',family:'#0284c7',elderly:'#5fa897'};
const STATUS_LABEL={active:'Active',inactive:'Suspended',pending_approval:'Pending approval'};
const ACTION_LABEL={login:'Logged in',logout:'Logged out',register:'Registered',admin_bootstrap:'Created first admin',user_create:'Created user',user_update:'Edited user',role_change:'Changed role',account_activate:'Activated account',account_suspend:'Suspended account',authorization_denied:'Access denied',issue_reset_code:'Issued reset code',reset_password:'Reset password',settings_change:'Changed settings',user_management:'Updated user'};
const actionLabel=a=>ACTION_LABEL[a]||String(a||'').replaceAll('_',' ');
function detailsText(d){ try{ const o=JSON.parse(d); if(o&&typeof o==='object') return Object.entries(o).map(([k,v])=>`${k.replaceAll('_',' ')}: ${v}`).join(' · '); }catch{} return d||''; }
const RoleBadge=({role})=><span className="badge bg-primarylight text-primarydark">{ROLE_LABEL[role]||role}</span>;
const StatusBadge=({status})=><span className={`badge ${status==='active'?'bg-green-100 text-green-800':status==='inactive'?'bg-slate-200 text-slate-800':'bg-amber-100 text-amber-900'}`}>{status==='active'?'● ':status==='inactive'?'■ ':'◆ '}{STATUS_LABEL[status]||status}</span>;

function AppointmentOverview({list}){
  const now=nowInAppZone(); const {upcoming}=splitAppointments(list,now); const weekEnd=addDays(now.date,7);
  const stats=[['Upcoming',upcoming.length],['Today',upcoming.filter(a=>a.appointment_date===now.date).length],['Next 7 days',upcoming.filter(a=>a.appointment_date<=weekEnd).length],['Completed',list.filter(a=>a.status==='Completed').length],['Cancelled',list.filter(a=>a.status==='Cancelled').length]];
  return <div className="space-y-4">
    <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3">{stats.map(([k,v])=><div key={k} className="rounded-xl border border-brand-border bg-brand-canvas/40 p-3"><dt className="text-xs font-bold uppercase text-brand-muted">{k}</dt><dd className="text-2xl font-extrabold tabular-nums text-brand-forest">{v}</dd></div>)}</dl>
    <AppointmentReminders appointments={list} showElderly limit={3} showHistory={false}/>
  </div>;
}

// ---------- Admin dashboard ----------
export function AdminDashboard({user,go}){
  const {data,error,refresh}=useData('/api/reports/admin-dashboard');
  const caregivers=useData('/api/caregivers');
  const health=useData('/api/health');
  const setup=useData('/api/auth/setup-status');
  const complaints=useData('/api/complaints/analytics');
  const appts=useData('/api/appointments');
  const d=data?.dashboard;
  const ca=complaints.data?.analytics;
  const now=useLocalNow(); // user's computer clock; re-renders every 30 s (greeting, "x min ago")
  const [toastNode,toast]=useToast();
  const [refreshing,setRefreshing]=useState(false);
  const refreshingRef=useRef(false); // blocks a second refresh while one is running
  const [refreshError,setRefreshError]=useState('');
  const [updatedAt,setUpdatedAt]=useState(null); // local time of the last successful load
  useEffect(()=>{ if(data&&!updatedAt) setUpdatedAt(new Date()); },[data,updatedAt]);

  // Re-fetch every figure on the page from the API. Old figures stay visible until the new ones arrive.
  async function refreshAll(){
    if(refreshingRef.current) return;
    refreshingRef.current=true; setRefreshing(true); setRefreshError('');
    try{
      const results=await Promise.allSettled([refresh(),caregivers.refresh(),health.refresh(),setup.refresh(),complaints.refresh(),appts.refresh()]);
      const failed=results.filter(r=>r.status==='rejected');
      if(!failed.length){ setUpdatedAt(new Date()); toast('Dashboard refreshed.'); }
      else{ const msg=failed[0].reason?.message||'Request failed'; setRefreshError(`Some figures could not be refreshed: ${msg.replace(/\.?$/,".")} The figures shown are from the last successful update.`); toast('Refresh failed. Please try again.','error'); }
    } finally { refreshingRef.current=false; setRefreshing(false); }
  }

  if(error) return <div className="space-y-5"><h2 className="text-2xl font-extrabold text-brand-forest">Administrator Dashboard</h2><ErrorState error={error} onRetry={refreshAll}/></div>;
  if(!d) return <div className="space-y-5" aria-busy="true">
    <Skeleton className="h-28"/>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{[...Array(4)].map((_,i)=><Skeleton key={i} className="h-28"/>)}</div>
    <div className="grid lg:grid-cols-2 gap-5"><Skeleton className="h-72"/><Skeleton className="h-72"/></div></div>;

  const cgList=caregivers.data?.caregivers||[];
  const cgAvail={
    available:cgList.filter(c=>c.status==='approved'&&c.availability==='available').length,
    busy:cgList.filter(c=>c.status==='approved'&&c.availability==='busy').length,
    offline:cgList.filter(c=>c.status==='approved'&&c.availability==='offline').length,
  };
  const h=health.data;
  const hOk=h?.status==='ok'&&h?.database_connected;
  const deniedCount=(d.recent_activity||[]).filter(a=>a.action==='authorization_denied').length;

  return <div className="space-y-6">
    <GreetingBanner
      role="admin"
      title={`${greetingForHour(now)}, ${user.name}`}
      meta={`Live figures · updated ${fmtLocalDateTime(updatedAt||now)} (${timeAgo(updatedAt||now)})`}
      subtitle="System-wide overview of user accounts, role distribution, caregiver readiness, requests, audit activity, and platform health."
      actions={<div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn bg-white text-brand-forest hover:bg-brand-mint min-h-[44px] px-4 text-sm font-bold" onClick={()=>go('users')}>
          <Icon name="userPlus" className="w-4 h-4"/> Manage Users
        </button>
        <button type="button" className="btn border border-white/25 bg-white/10 hover:bg-white/20 text-white min-h-[44px] px-4 text-sm font-bold" onClick={refreshAll} disabled={refreshing} aria-busy={refreshing}>
          <Icon name="refresh" className={`w-4 h-4${refreshing?' animate-spin':''}`}/> {refreshing?'Refreshing…':'Refresh'}
        </button>
      </div>}
    />

    {toastNode}
    {refreshError&&<p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">{refreshError}</p>}

    <ActiveEmergencyBanner alerts={d.emergencies.recent_active.map(a=>({...a,status:'Active'}))} onOpen={()=>go('emergency')}/>

    {(d.caregivers.pending_approval>0||d.users.by_status.pending_approval>0)&&<div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="status">
      <div className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-200/70 text-amber-900">
          <Icon name="alert" className="w-5 h-5"/>
        </span>
        <div>
          <p className="font-bold text-amber-950">{d.users.by_status.pending_approval} account(s) waiting for approval</p>
          <p className="text-xs text-amber-900">{d.caregivers.pending_approval} pending caregiver profile(s)</p>
        </div>
      </div>
      <button type="button" className="btn-light btn-small shrink-0" onClick={()=>go('users')}>Review in Users</button>
    </div>}

    {/* Top KPI Strip */}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <KpiCard icon="users" label="Total Users" value={d.users.total} subtext={`${d.users.by_status.active} active · ${d.users.by_status.inactive} inactive`} tone="teal" onClick={()=>go('users')}/>
      <KpiCard icon="stethoscope" label="Caregivers" value={d.caregivers.total} subtext={`${d.caregivers.approved} approved · ${d.caregivers.pending_approval} pending`} tone="emerald" onClick={()=>go('users')}/>
      <KpiCard icon="requests" label="Assistance Requests" value={d.requests.total} subtext={`${d.requests.pending} pending · ${d.requests.active} active`} tone="blue" onClick={()=>go('requests')}/>
      <KpiCard icon="siren" label="Active Emergencies" value={d.emergencies.active} subtext={`${d.emergencies.last_7_days} in last 7 days`} tone="neutral" alertWhenPositive onClick={()=>go('emergency')}/>
    </div>

    {/* Management Shortcuts + System Health (real /api/health & /api/auth/setup-status data only) */}
    <div className="grid lg:grid-cols-3 gap-6">
      <SectionCard title="Administration Shortcuts" subtitle="Quick access to core admin controls" icon="settings" className="lg:col-span-2">
        <div className="grid sm:grid-cols-2 gap-3">
          {[
            {icon:'users',title:'User Management',desc:'Create, edit, suspend, or approve accounts',action:()=>go('users')},
            {icon:'shield',title:'Role Management',desc:'Assign admin, coordinator, caregiver, family & elderly roles',action:()=>go('users')},
            {icon:'fileText',title:'Audit Log',desc:`Inspect sign-ins, role changes & ${deniedCount?`${deniedCount} recent denied`:'security events'}`,action:()=>go('audit')},
            {icon:'messageSquare',title:'Complaint Management',desc:`${ca?`${ca.total} total · ${ca.by_status.Submitted} new`:'Review, investigate & resolve complaints'}`,action:()=>go('complaints')},
            {icon:'activity',title:'Analytics & Exports',desc:'KPI trends, care quality metrics, PDF/Excel/CSV reports & history',action:()=>go('analytics')},
            {icon:'chart',title:'Reports & Settings',desc:'Export requests CSV, manage categories & system settings',action:()=>go('admin')},
          ].map(s=><button key={s.title} type="button" onClick={s.action} className="group rounded-xl border border-brand-border bg-brand-canvas/40 hover:bg-white hover:border-primary p-4 text-left transition-colors flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white border border-brand-border text-primary group-hover:bg-brand-mint/60">
              <Icon name={s.icon} className="w-5 h-5"/>
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-sm text-brand-forest flex items-center justify-between gap-2">
                <span>{s.title}</span>
                <Icon name="arrowRight" className="w-4 h-4 text-brand-muted group-hover:text-primary"/>
              </p>
              <p className="text-xs text-brand-muted mt-0.5 leading-snug">{s.desc}</p>
            </div>
          </button>)}
        </div>
      </SectionCard>

      <SectionCard title="System Health" subtitle="Live status from /api/health" icon="database">
        <div className="space-y-3">
          <div className={`rounded-xl border p-3.5 flex items-center justify-between gap-2 ${health.error?'border-red-200 bg-red-50':hOk?'border-emerald-200 bg-emerald-50/70':'border-brand-border bg-brand-canvas'}`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${health.error?'bg-danger':hOk?'bg-emerald-600':'bg-amber-500'}`} aria-hidden="true"/>
              <span className="text-sm font-bold text-brand-forest truncate">API &amp; Database</span>
            </div>
            <span className={`text-xs font-extrabold uppercase tracking-wide ${health.error?'text-danger':hOk?'text-emerald-900':'text-amber-900'}`}>
              {health.error?'Error':!h?'Checking…':hOk?'Healthy':'Degraded'}
            </span>
          </div>

          <dl className="divide-y divide-brand-border/60 text-sm">
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-brand-muted">Database mode</dt>
              <dd className="font-bold text-brand-forest capitalize">{h?.database_mode||'—'}</dd>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-brand-muted">DB connection</dt>
              <dd className="font-bold text-brand-forest">{h?h.database_connected?'Connected':'Disconnected':'—'}</dd>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-brand-muted">Auth provider</dt>
              <dd className="font-bold text-brand-forest capitalize">{setup.data?.auth_mode||'—'}</dd>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-brand-muted">Elderly profiles</dt>
              <dd className="font-bold tabular-nums text-brand-forest">{d.elderly_profiles}</dd>
            </div>
          </dl>
        </div>
      </SectionCard>
    </div>

    {/* Charts Row: Users by Role, Account Status & Caregiver Stats, Requests by Status */}
    <div className="grid lg:grid-cols-3 gap-6">
      <SectionCard title="Users by Role" subtitle={`${d.users.total} total accounts`} icon="users">
        {d.users.total?<DonutChart totalLabel="users" segments={ROLES.map(r=>({label:ROLE_LABEL[r],value:d.users.by_role[r]||0,color:ROLE_COLORS[r]}))}/>:<EmptyState compact icon="users" title="No users yet"/>}
      </SectionCard>

      <SectionCard title="Account & Caregiver Status" subtitle="Active, suspended & readiness breakdown" icon="shield">
        <div className="space-y-4">
          <HBarChart
            unit="accounts"
            showTable={false}
            data={[
              {label:'Active accounts',value:d.users.by_status.active||0,color:'bg-emerald-600'},
              {label:'Suspended',value:d.users.by_status.inactive||0,color:'bg-slate-400'},
              {label:'Pending approval',value:d.users.by_status.pending_approval||0,color:'bg-amber-500'},
            ]}
          />
          <div className="pt-3 border-t border-brand-border/70">
            <p className="text-xs font-bold uppercase tracking-wider text-brand-muted mb-2">Approved caregiver availability</p>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ['Available',cgAvail.available,'text-emerald-800 bg-emerald-50 border-emerald-200'],
                ['Busy',cgAvail.busy,'text-amber-900 bg-amber-50 border-amber-200'],
                ['Offline',cgAvail.offline,'text-slate-700 bg-slate-100 border-slate-200'],
              ].map(([l,v,cls])=><div key={l} className={`rounded-xl border p-2.5 ${cls}`}>
                <div className="text-xl font-extrabold tabular-nums">{v}</div>
                <div className="text-[11px] font-semibold">{l}</div>
              </div>)}
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Requests by Status" subtitle={`${d.requests.total} total requests`} icon="requests">
        {d.requests.total?<HBarChart unit="requests" data={Object.entries(d.requests.by_status).map(([k,v])=>({label:k,value:v}))}/>:<EmptyState compact icon="requests" title="No assistance requests yet"/>}
      </SectionCard>
    </div>

    {/* Activity Charts & Emergency Overview */}
    <div className="grid lg:grid-cols-2 gap-6">
      <SectionCard title="New Registrations" subtitle="Daily account sign-ups (last 14 days)" icon="chart">
        <ColumnChart data={d.registrations_by_day} unit="registrations"/>
      </SectionCard>

      <SectionCard title="Emergency Overview" subtitle="Platform-wide SOS monitoring" icon="siren" action={<TextActionLink onClick={()=>go('emergency')}>Open</TextActionLink>}>
        <div className="grid grid-cols-3 gap-3 mb-4 text-center">
          {[['Active now',d.emergencies.active],['Last 7 days',d.emergencies.last_7_days],['All time',d.emergencies.total]].map(([l,v])=><div key={l} className="rounded-xl bg-brand-canvas border border-brand-border/70 p-3">
            <div className="text-2xl font-extrabold tabular-nums text-brand-forest">{v}</div>
            <div className="text-xs font-semibold text-brand-muted">{l}</div>
          </div>)}
        </div>
        {d.emergencies.recent_active.length?<ul className="divide-y divide-brand-border/60">{d.emergencies.recent_active.map(a=><li key={a.id} className="py-2.5 flex justify-between gap-3">
          <div className="min-w-0">
            <b className="text-sm text-red-950 block">{a.alert_type} — {a.elderly_name||'Unknown'}</b>
            <div className="text-xs text-brand-muted truncate">{a.description}</div>
          </div>
          <span className="text-xs text-brand-muted whitespace-nowrap">{timeAgo(a.created_at)}</span>
        </li>)}</ul>
          :<div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-900 font-semibold flex items-center gap-2">
            <Icon name="checkCircle" className="w-4 h-4"/> No active emergencies right now.
          </div>}
      </SectionCard>
    </div>

    {/* Appointment statistics + upcoming reminders (real /api/appointments records) */}
    <SectionCard title="Appointments" subtitle="Statistics and the next upcoming visits" icon="calendar" action={<TextActionLink onClick={()=>go('appointments')}>All appointments</TextActionLink>}>
      {appts.error?<ErrorState error={appts.error} onRetry={appts.reload}/>:!appts.data?<Skeleton className="h-24"/>:<AppointmentOverview list={appts.data.appointments||[]}/>}
    </SectionCard>

    {/* Recent Registrations & Audit Log Overview */}
    <div className="grid lg:grid-cols-2 gap-6">
      <SectionCard title="Recent Registrations" subtitle="Latest users added to the platform" icon="users" action={<TextActionLink onClick={()=>go('users')}>All users</TextActionLink>}>
        {d.recent_registrations.length?<ul className="divide-y divide-brand-border/60">{d.recent_registrations.map(u=><li key={u.id} className="py-2.5 first:pt-0 last:pb-0 flex justify-between items-center gap-3">
          <div className="min-w-0"><b className="block text-sm text-brand-forest truncate">{u.name}</b><span className="text-xs text-brand-muted truncate block">{u.email}</span></div>
          <div className="text-right shrink-0"><RoleBadge role={u.role}/><div className="text-[11px] text-brand-muted mt-1">{fmtDate(u.created_at)}</div></div>
        </li>)}</ul>:<EmptyState compact icon="users" title="No registrations yet"/>}
      </SectionCard>

      <SectionCard title="Audit Log Overview" subtitle="Recent security and account events" icon="fileText" action={<TextActionLink onClick={()=>go('audit')}>Full audit log</TextActionLink>}>
        {d.recent_activity.length?<ul className="divide-y divide-brand-border/60">{d.recent_activity.map(a=><li key={a.id} className="py-2.5 first:pt-0 last:pb-0 flex justify-between gap-3">
          <div className="min-w-0 text-sm">
            <b className="text-brand-forest">{a.actor_name}</b> <span className={a.action==='authorization_denied'?'text-danger font-semibold':'text-brand-muted'}>{actionLabel(a.action).toLowerCase()}</span>
            <div className="text-xs text-brand-muted truncate mt-0.5">{detailsText(a.details)}</div>
          </div>
          <span className="text-xs text-brand-muted whitespace-nowrap shrink-0">{timeAgo(a.created_at)}</span>
        </li>)}</ul>:<EmptyState compact icon="fileText" title="No activity recorded yet"/>}
      </SectionCard>
    </div>

    {/* Complaint Analytics (Real database records via /api/complaints/analytics) */}
    <SectionCard
      title="Complaint Analytics"
      subtitle="Live complaint counts, category breakdown, and 14-day resolution trends"
      icon="messageSquare"
      action={<TextActionLink onClick={()=>go('complaints')}>Manage complaints</TextActionLink>}
    >
      {complaints.error?<ErrorState error={complaints.error} onRetry={complaints.reload}/>:!ca?<Skeleton className="h-44"/>:<div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            ['Total',ca.total,'bg-brand-canvas border-brand-border text-brand-forest'],
            ['New',ca.by_status.Submitted,'bg-blue-50 border-blue-200 text-blue-900'],
            ['Under Review',ca.by_status['Under Review'],'bg-sky-50 border-sky-200 text-sky-900'],
            ['In Progress',ca.by_status['In Progress'],'bg-amber-50 border-amber-200 text-amber-900'],
            ['Resolved',ca.by_status.Resolved,'bg-emerald-50 border-emerald-200 text-emerald-900'],
            ['Rejected',ca.by_status.Rejected,'bg-red-50 border-red-200 text-red-900'],
          ].map(([label,val,cls])=><div key={label} className={`rounded-xl border p-3 text-center ${cls}`}>
            <div className="text-2xl font-extrabold tabular-nums">{val}</div>
            <div className="text-xs font-semibold mt-0.5">{label}</div>
          </div>)}
        </div>
        <div className="grid lg:grid-cols-2 gap-6">
          <div>
            <h4 className="text-sm font-extrabold text-brand-forest mb-3">Complaints by Category</h4>
            {ca.by_category.length?<HBarChart unit="complaints" data={ca.by_category.map(x=>({label:x.category,value:x.count}))}/>:<EmptyState compact icon="messageSquare" title="No complaints submitted yet"/>}
          </div>
          <div>
            <h4 className="text-sm font-extrabold text-brand-forest mb-3">Complaint Resolution Trends (Last 14 Days)</h4>
            <ColumnChart data={ca.resolved_by_day} unit="resolved"/>
          </div>
        </div>
      </div>}
    </SectionCard>
  </div>;
}

// ---------- User management ----------
// ---------- Registration approvals ----------
// Caregiver registrations: coordinators and admins. Coordinator registrations: admins only.
// The API enforces the same rules; this panel only shows what the signed-in role may decide.
function ApprovalQueue({user,onChanged,toast}){
  const {data,error,reload}=useData('/api/auth/approvals');
  const [confirm,setConfirm]=useState(null); const [busy,setBusy]=useState(false); const [reason,setReason]=useState('');
  const isAdmin=user.role==='admin';
  async function decide(){
    const {u,approve}=confirm; setBusy(true);
    try{ const r=await post(`/api/auth/users/${u.id}/${approve?'approve':'reject'}`,approve?{}:{reason}); toast(r.message); setConfirm(null); setReason(''); reload(); onChanged?.(); }
    catch(e){ toast(e.message,'error'); setConfirm(null); }
    finally{ setBusy(false); }
  }
  const pending=data?.pending||[];
  const groups=[['caregiver','Pending caregiver registrations'],...(isAdmin?[['coordinator','Pending coordinator registrations']]:[])];
  return <section className="card space-y-4" aria-labelledby="approvals-title">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 id="approvals-title" className="text-xl font-black">Registration approvals</h3>
        <p className="text-sm text-slate-500">{isAdmin?'Approve or reject caregiver and coordinator registrations.':'Approve or reject caregiver registrations. Coordinator registrations are decided by an administrator.'}</p></div>
      {data&&<span className={`badge text-base ${pending.length?'bg-amber-100 text-amber-900':'bg-green-100 text-green-800'}`} aria-label={`${pending.length} registrations waiting for approval`}>{pending.length} pending</span>}
    </div>
    {error?<ErrorState error={error} onRetry={reload}/>:!data?<SkeletonRows rows={2}/>:groups.map(([role,title])=>{ const rows=pending.filter(u=>u.role===role);
      return <div key={role} className="space-y-2"><h4 className="font-black text-brand-forest">{title} <span className="text-slate-500 font-semibold">({rows.length})</span></h4>
        {!rows.length?<p className="text-slate-500 rounded-xl bg-slate-50 p-3">No {ROLE_LABEL[role].toLowerCase()} registrations are waiting.</p>:
        <ul className="divide-y rounded-xl border border-brand-border">{rows.map(u=><li key={u.id} className="p-3 flex flex-col md:flex-row md:items-center gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1"><Avatar name={u.name} src={u.avatar_url} alt="" className="h-11 w-11 rounded-full bg-brand-mint text-brand-forest text-sm"/>
            <div className="min-w-0"><b className="block truncate">{u.name}</b><span className="text-sm text-slate-500 block truncate">{u.email}</span>
              <span className="text-sm text-slate-500">Requested role: <b>{ROLE_LABEL[u.requested_role]||u.requested_role}</b>{u.specialization?<> · {u.specialization}</>:null} · Registered {fmtDateTime(u.created_at)}</span></div></div>
          <div className="flex flex-wrap items-center gap-2"><StatusBadge status={u.status}/>
            <button className="btn-primary btn-small min-h-[44px]" onClick={()=>setConfirm({u,approve:true})} aria-label={`Approve ${u.name}`}>Approve</button>
            <button className="btn-danger btn-small min-h-[44px]" onClick={()=>{setReason('');setConfirm({u,approve:false});}} aria-label={`Reject ${u.name}`}>Reject</button></div>
        </li>)}</ul>}</div>; })}
    {confirm&&<ConfirmDialog title={confirm.approve?`Approve ${ROLE_LABEL[confirm.u.role].toLowerCase()} registration?`:`Reject ${ROLE_LABEL[confirm.u.role].toLowerCase()} registration?`}
      message={confirm.approve?<><b>{confirm.u.name}</b> ({confirm.u.email}) will be able to sign in as a <b>{ROLE_LABEL[confirm.u.role]}</b>{confirm.u.role==='coordinator'?<span className="block mt-2 text-amber-900">Coordinators can see the care records of every elderly person.</span>:null}<span className="block mt-2 text-slate-600">They will be notified.</span></>
        :<><b>{confirm.u.name}</b> will not be able to sign in. Their account is kept as inactive and the decision is recorded in the audit log.<label className="block mt-3"><span className="label">Reason (optional, sent to the applicant)</span><textarea className="input" rows="2" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label></>}
      confirmLabel={confirm.approve?'Approve':'Reject'} danger={!confirm.approve} busy={busy} onCancel={()=>setConfirm(null)} onConfirm={decide}/>}
  </section>;
}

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
      <p className="text-slate-500">{isAdmin?'Manage accounts, roles and access.':'You can approve or reject caregiver registrations. Other account changes are made by an administrator.'}</p></div>
      {isAdmin&&<button className="btn-primary" onClick={()=>setCreating(true)}>+ Add user</button>}</div>
    <ApprovalQueue user={user} toast={toast} onChanged={reload}/>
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
            <td className="py-3 pr-3"><div className="flex items-center gap-3"><Avatar name={u.name} src={u.avatar_url} alt="" className="h-10 w-10 rounded-full bg-brand-mint text-brand-forest text-sm"/><div className="min-w-0"><b>{u.name}</b>{u.id===user.id&&<span className="text-sm text-slate-500"> (you)</span>}<div className="text-sm text-slate-500">{u.email}</div></div></div></td>
            <td className="pr-3"><RoleBadge role={u.role}/></td><td className="pr-3"><StatusBadge status={u.status}/></td>
            <td className="pr-3 whitespace-nowrap">{fmtDate(u.created_at)}</td><td className="pr-3 whitespace-nowrap" title={fmtDateTime(u.last_activity_at)}>{timeAgo(u.last_activity_at)}</td>
            <td className="text-right"><button className="btn-light btn-small" onClick={()=>setSelected(u.id)} aria-label={`View ${u.name}`}>View</button></td></tr>)}</tbody></table></div>
        <ul className="md:hidden divide-y">{data.users.map(u=><li key={u.id}><button className="w-full text-left py-3 flex justify-between items-center gap-3" onClick={()=>setSelected(u.id)}>
          <Avatar name={u.name} src={u.avatar_url} alt="" className="h-11 w-11 rounded-full bg-brand-mint text-brand-forest text-sm"/>
          <div className="min-w-0 flex-1"><b className="block truncate">{u.name}</b><span className="text-sm text-slate-500 block truncate">{u.email}</span><span className="text-sm text-slate-500">Joined {fmtDate(u.created_at)} · {timeAgo(u.last_activity_at)}</span></div>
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
      <div className="flex flex-wrap items-center gap-3"><Avatar name={u.name} src={u.avatar_url} className="h-16 w-16 rounded-full bg-brand-forest text-white text-lg"/><div className="flex flex-wrap gap-2"><RoleBadge role={u.role}/><StatusBadge status={u.status}/>{self&&<span className="badge bg-slate-100 text-slate-700">This is you</span>}</div></div>
      {u.role==='elderly'&&!self&&<div className="rounded-xl border border-brand-border p-4"><AvatarEditor self={false} userId={u.id} name={u.name} src={u.avatar_url} onChange={()=>{reload();onChanged('Profile picture updated.');}}/></div>}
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
          {data.auth_mode==='legacy'
            ?<button className="btn-light btn-small" onClick={()=>setConfirm({title:'Issue a password reset code?',message:<>A one-time code for <b>{u.name}</b> will be shown to you. It expires in 1 hour.</>,label:'Issue code',fn:async()=>{ const r=await post(`/api/auth/users/${u.id}/reset-code`); setCode(r); return r; }})}>Issue reset code</button>
            :<button className="btn-light btn-small" onClick={()=>setConfirm({title:'Send password setup/reset email?',message:<>A 6-digit password reset code will be emailed to <b>{u.email}</b>. No code is shown to you.</>,label:'Send email',fn:async()=>{ const r=await post(`/api/auth/users/${u.id}/send-reset-email`); toast(r.message); return r; }})}>Send reset email</button>}</div></>}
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
  const setup=useData('/api/auth/setup-status');
  const isProviderMode=setup.data?.auth_mode==='supabase'||setup.data?.auth_mode==='local';
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  async function submit(e){ e.preventDefault(); setBusy(true); setErr(''); try{ const r=await post('/api/auth/users',form); setResult(r); onCreated(); toast(`${r.user.name} created.`); }catch(e){ setErr(e.message); }finally{ setBusy(false); } }
  if(result) return <Modal title="Account created" onClose={onClose} footer={<button className="btn-primary btn-small" onClick={onClose} data-autofocus>Done</button>}>
    {result.setup_code
      ?<><p><b>{result.user.name}</b> ({ROLE_LABEL[result.user.role]}) has been created. Give them this one-time setup code. On the login page they choose <b>Forgot password</b>, enter their email, this code and a new password.</p>
        <p className="my-4 text-center text-4xl font-black tracking-[0.3em] select-all">{result.setup_code}</p><p className="text-sm text-slate-600">Expires {fmtDateTime(result.expires_at)}. It is not shown again.</p></>
      :<p className={result.setup_email_sent===false?'rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-950 font-semibold':''}>{result.message}</p>}</Modal>;
  return <Modal title="Add user" onClose={onClose}>
    <form className="space-y-4" onSubmit={submit}>
      {err&&<div className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800 font-semibold" role="alert">{err}</div>}
      <Field label="Full name" required value={form.name} onChange={e=>set('name',e.target.value)} data-autofocus/>
      <Field label="Email" type="email" required value={form.email} onChange={e=>set('email',e.target.value)}/>
      <Field label="Phone (optional)" value={form.phone} onChange={e=>set('phone',e.target.value)}/>
      <Field label="Role" options={ROLES.map(r=>({value:r,label:ROLE_LABEL[r]}))} value={form.role} onChange={e=>set('role',e.target.value)}/>
      {form.role==='admin'&&<p className="text-sm text-amber-900">Administrators can manage users, roles, system settings, and view sensitive information for all elderly people.</p>}
      {form.role==='coordinator'&&<p className="text-sm text-amber-900">Coordinators manage requests, caregiver assignments, emergencies, complaints, and operational reports for elderly people (without admin settings or user management access).</p>}
      <p className="text-sm text-slate-600">{isProviderMode?'You do not set a password. A 6-digit password setup code will be emailed to the new user so they can verify their email and choose their own password.':'You do not set a password. The new user receives a one-time setup code and chooses their own password.'}</p>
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
