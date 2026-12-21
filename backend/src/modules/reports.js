import { Router } from 'express';
import { all,get,insert,one,update } from '../db.js';
import { auth,canManageElderly,caregiverOf,elderlyContext,isStaff,requireFields,roles,wrap,audit,notifyRoles } from '../shared.js';
const r=Router(); r.use(auth);
r.post('/feedback',roles('elderly','family','admin'),wrap(async(req,res)=>{
  const err=requireFields(req.body,['request_id','rating']); if(err)return res.status(400).json({error:err});
  const rating=Number(req.body.rating); if(!Number.isInteger(rating)||rating<1||rating>5)return res.status(400).json({error:'Rating must be between 1 and 5'});
  const reqRow=await get('assistance_requests',req.body.request_id); if(!reqRow)return res.status(404).json({error:'Request not found'});
  if(!isStaff(req.user)&&!await canManageElderly(req.user,reqRow.elderly_id))return res.status(403).json({error:'You can only rate requests for your own profile'});
  const f=await insert('feedback',{request_id:reqRow.id,elderly_id:reqRow.elderly_id,caregiver_id:reqRow.assigned_caregiver_id||'',submitted_by:req.user.id,rating:String(rating),comments:String(req.body.comments||'').slice(0,2000)});
  await notifyRoles(['coordinator','admin'],'feedback','New feedback received',`Rating ${rating}/5 for ${reqRow.category} request.`,'feedback',f.id);
  await audit(req.user.id,'feedback','feedback',f.id,`Rating ${rating}`); res.status(201).json({feedback:f});
}));
// Elderly/family: feedback they submitted. Caregiver: feedback about their own work. Staff: all.
r.get('/feedback',wrap(async(req,res)=>{ let rows=await all('feedback');
  if(req.user.role==='elderly'||req.user.role==='family')rows=rows.filter(x=>x.submitted_by===req.user.id);
  else if(req.user.role==='caregiver'){ const cg=await caregiverOf(req.user); rows=cg?rows.filter(x=>x.caregiver_id===cg.id):[]; }
  res.json({feedback:rows}); }));
// Staff get system-wide totals; everyone else gets totals for only the records they can see.
async function summary(user){
  let [users,profiles,requests,tasks,meds,appts,alerts,trips,feedback]=await Promise.all(['users','elderly_profiles','assistance_requests','caregiver_tasks','medications','appointments','emergency_alerts','transport_requests','feedback'].map(t=>all(t)));
  if(!isStaff(user)){
    const ids=await elderlyContext(user)||[]; const mine=r=>ids.includes(r.elderly_id);
    const cg=await caregiverOf(user);
    users=[]; profiles=profiles.filter(p=>ids.includes(p.id)); meds=meds.filter(mine); appts=appts.filter(mine); alerts=alerts.filter(mine);
    if(cg){ requests=requests.filter(x=>x.assigned_caregiver_id===cg.id); tasks=tasks.filter(x=>x.caregiver_id===cg.id); trips=trips.filter(x=>x.assigned_caregiver_id===cg.id); feedback=feedback.filter(x=>x.caregiver_id===cg.id); }
    else { requests=requests.filter(mine); tasks=tasks.filter(mine); trips=trips.filter(mine); feedback=feedback.filter(x=>x.submitted_by===user.id); }
  }
  const countBy=(rows,key)=>rows.reduce((a,x)=>{a[x[key]]=(a[x[key]]||0)+1;return a;},{});
  return {users:users.length,elderly_profiles:profiles.length,requests:requests.length,requests_by_status:countBy(requests,'status'),tasks:tasks.length,tasks_by_status:countBy(tasks,'status'),medications:meds.length,appointments:appts.length,active_emergency_alerts:alerts.filter(a=>a.status==='Active').length,emergency_alerts:alerts.length,transport_requests:trips.length,transport_by_status:countBy(trips,'status'),feedback:feedback.length,average_rating:feedback.length?(feedback.reduce((s,x)=>s+Number(x.rating||0),0)/feedback.length).toFixed(2):'0'};
}
r.get('/reports/summary',roles('coordinator','admin','family','elderly','caregiver'),wrap(async(req,res)=>res.json({summary:await summary(req.user)})));
r.get('/reports/export.csv',roles('coordinator','admin'),wrap(async(req,res)=>{
  const rows=await all('assistance_requests');
  const esc=v=>`"${String(v??'').replaceAll('"','""')}"`;
  const csv=['id,elderly_id,category,description,priority,status,assigned_caregiver_id,created_at,completed_at',...rows.map(x=>[x.id,x.elderly_id,x.category,x.description,x.priority,x.status,x.assigned_caregiver_id,x.created_at,x.completed_at].map(esc).join(','))].join('\n');
  await audit(req.user.id,'export_csv','reports','','Requests CSV exported');
  res.setHeader('Content-Type','text/csv'); res.setHeader('Content-Disposition','attachment; filename="smart-elderly-requests.csv"'); res.send(csv);
}));
// Audit log (read-only; there is no endpoint that edits or deletes entries). Filters + pagination.
r.get('/audit-logs',roles('admin','coordinator'),wrap(async(req,res)=>{
  const pageSize=Math.min(Math.max(parseInt(req.query.page_size)||25,1),100);
  let rows=await all('audit_logs');
  if(req.query.action) rows=rows.filter(a=>a.action===req.query.action);
  if(req.query.user_id) rows=rows.filter(a=>a.user_id===req.query.user_id||a.entity_id===req.query.user_id);
  const q=String(req.query.q||'').trim().toLowerCase();
  if(q) rows=rows.filter(a=>`${a.action} ${a.entity_type} ${a.details}`.toLowerCase().includes(q));
  rows.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
  const total=rows.length, pages=Math.max(1,Math.ceil(total/pageSize)), page=Math.min(Math.max(parseInt(req.query.page)||1,1),pages);
  const users=Object.fromEntries((await all('users')).map(u=>[u.id,u]));
  const actions=[...new Set((await all('audit_logs')).map(a=>a.action))].sort();
  res.json({audit_logs:rows.slice((page-1)*pageSize,page*pageSize).map(a=>({...a,actor_name:users[a.user_id]?.name||'',actor_email:users[a.user_id]?.email||'',target_name:a.entity_type==='users'?users[a.entity_id]?.name||'':''})),total,page,page_size:pageSize,pages,actions});
}));

// Admin dashboard: every figure is computed from the database on each request.
r.get('/reports/admin-dashboard',roles('admin','coordinator'),wrap(async(req,res)=>{
  const [users,profiles,requests,alerts,logs,caregivers]=await Promise.all(['users','elderly_profiles','assistance_requests','emergency_alerts','audit_logs','caregivers'].map(t=>all(t)));
  const byName=Object.fromEntries(users.map(u=>[u.id,u]));
  const count=(rows,key)=>rows.reduce((a,x)=>{a[x[key]]=(a[x[key]]||0)+1;return a;},{});
  const roleCounts={elderly:0,family:0,caregiver:0,coordinator:0,admin:0,...count(users,'role')};
  const statusCounts={active:0,inactive:0,pending_approval:0,...count(users,'status')};
  const reqStatus={Submitted:0,Assigned:0,'In Progress':0,Completed:0,Cancelled:0,...count(requests,'status')};
  // Registrations per day for the last 14 days (UTC dates).
  const days=[...Array(14)].map((_,i)=>new Date(Date.now()-(13-i)*86400000).toISOString().slice(0,10));
  const regs=Object.fromEntries(days.map(d=>[d,0])); for(const u of users){ const d=String(u.created_at||'').slice(0,10); if(d in regs) regs[d]++; }
  const since7=new Date(Date.now()-7*86400000).toISOString();
  const recent=(rows,n)=>[...rows].sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))).slice(0,n);
  const elderlyName=id=>{ const p=profiles.find(x=>x.id===id); return byName[p?.user_id]?.name||''; };
  res.json({dashboard:{
    generated_at:new Date().toISOString(),
    users:{ total:users.length, by_role:roleCounts, by_status:statusCounts },
    elderly_profiles:profiles.length,
    caregivers:{ total:roleCounts.caregiver, approved:caregivers.filter(c=>c.status==='approved').length, pending_approval:caregivers.filter(c=>c.status==='pending_approval').length },
    requests:{ total:requests.length, pending:reqStatus.Submitted, active:reqStatus.Assigned+reqStatus['In Progress'], by_status:reqStatus },
    emergencies:{ active:alerts.filter(a=>a.status==='Active').length, total:alerts.length, last_7_days:alerts.filter(a=>String(a.created_at)>=since7).length,
      recent_active:recent(alerts.filter(a=>a.status==='Active'),5).map(a=>({id:a.id,alert_type:a.alert_type,description:a.description,created_at:a.created_at,elderly_name:elderlyName(a.elderly_id)})) },
    registrations_by_day:days.map(d=>({date:d,count:regs[d]})),
    recent_registrations:recent(users,6).map(u=>({id:u.id,name:u.name,email:u.email,role:u.role,status:u.status,created_at:u.created_at})),
    recent_activity:recent(logs,10).map(a=>({id:a.id,action:a.action,entity_type:a.entity_type,details:a.details,created_at:a.created_at,actor_name:byName[a.user_id]?.name||'System'})),
  }});
}));
r.get('/settings',wrap(async(req,res)=>res.json({settings:await all('settings')})));
// System-managed keys (e.g. the closed first-admin bootstrap) cannot be changed through the API.
const RESERVED_SETTINGS=['admin_bootstrap_closed'];
r.put('/settings',roles('admin'),wrap(async(req,res)=>{ const entries=Object.entries(req.body||{}); const bad=entries.find(([k])=>!/^[a-z0-9_]{1,64}$/.test(k)); if(bad) return res.status(400).json({error:`Invalid setting key: ${bad[0]}`}); const reserved=entries.find(([k])=>RESERVED_SETTINGS.includes(k)); if(reserved){ await audit(req.user.id,'authorization_denied','settings',reserved[0],{ reason:'reserved setting' }); return res.status(403).json({error:`${reserved[0]} is managed by the system and cannot be changed`}); } const out=[]; for(const [key,value] of entries){ const old=await one('settings',{key}); out.push(old?await update('settings',old.id,{value:String(value)}):await insert('settings',{key,value:String(value)})); } await audit(req.user.id,'settings_change','settings',entries.map(([k])=>k).join(','),{ settings:entries.map(([k])=>k).join(','), by:req.user.email }); res.json({settings:out}); }));
export default r;
