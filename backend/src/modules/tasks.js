import { Router } from 'express';
import { all,get,mapByIds,one,update } from '../db.js';
import { auth,caregiverOf,elderlyUserId,familyUserIds,notifyUsers,roles,wrap,audit } from '../shared.js';
const r=Router(); r.use(auth);
// Tasks belong to caregivers; coordinators/admins see all. Elderly/family follow progress via requests.
const TASK_ROLES=['caregiver','coordinator','admin'];
async function ownsTask(user,t){ if(user.role!=='caregiver') return true; const cg=await caregiverOf(user); return !!cg&&cg.id===t.caregiver_id; }
async function enrich(t){ const req=await get('assistance_requests',t.request_id); const p=await get('elderly_profiles',t.elderly_id); const eu=p?await get('users',p.user_id):null; const cg=await get('caregivers',t.caregiver_id); const cgu=cg?await get('users',cg.user_id):null; return {...t,category:req?.category||'',elderly_name:eu?.name||'',caregiver_name:cgu?.name||'',address:p?.address||''}; }
// List version of enrich(): same output, with batched lookups instead of 5 queries per task.
async function enrichAll(rows){
  const [reqs,profiles,cgs]=await Promise.all([mapByIds('assistance_requests',rows.map(t=>t.request_id)),mapByIds('elderly_profiles',rows.map(t=>t.elderly_id)),mapByIds('caregivers',rows.map(t=>t.caregiver_id))]);
  const users=await mapByIds('users',[...[...profiles.values()].map(p=>p.user_id),...[...cgs.values()].map(c=>c.user_id)]);
  return rows.map(t=>{ const req=reqs.get(t.request_id); const p=profiles.get(t.elderly_id); const eu=p?users.get(p.user_id):null; const cg=cgs.get(t.caregiver_id); const cgu=cg?users.get(cg.user_id):null; return {...t,category:req?.category||'',elderly_name:eu?.name||'',caregiver_name:cgu?.name||'',address:p?.address||''}; });
}
r.get('/tasks',roles(...TASK_ROLES),wrap(async(req,res)=>{ let rows; if(req.user.role==='caregiver'){const cg=await caregiverOf(req.user); rows=cg?await all('caregiver_tasks',{caregiver_id:cg.id}):[];} else rows=await all('caregiver_tasks'); if(req.query.status)rows=rows.filter(x=>x.status===req.query.status); res.json({tasks:await enrichAll(rows)}); }));
r.get('/tasks/:id',roles(...TASK_ROLES),wrap(async(req,res)=>{ const t=await get('caregiver_tasks',req.params.id); if(!t)return res.status(404).json({error:'Task not found'}); if(!await ownsTask(req.user,t))return res.status(403).json({error:'This task is not assigned to you'}); res.json({task:await enrich(t)}); }));
r.patch('/tasks/:id/status',roles(...TASK_ROLES),wrap(async(req,res)=>{
  const t=await get('caregiver_tasks',req.params.id); if(!t)return res.status(404).json({error:'Task not found'});
  if(!await ownsTask(req.user,t))return res.status(403).json({error:'This task is not assigned to you'});
  const action=req.body.action||req.body.status;
  const map={accept:'Accepted',Accepted:'Accepted',start:'In Progress','In Progress':'In Progress',complete:'Completed',Completed:'Completed',cancel:'Cancelled',Cancelled:'Cancelled'};
  const status=map[action]; if(!status)return res.status(400).json({error:'Invalid task action'});
  if(status==='Cancelled'&&req.user.role==='caregiver') return res.status(403).json({error:'Please ask the coordinator to cancel or reassign this task.'});
  const allowed={Assigned:['Accepted','Cancelled'],Accepted:['In Progress','Cancelled'],'In Progress':['Completed','Cancelled'],Completed:[],Cancelled:[]};
  if(!allowed[t.status]?.includes(status))return res.status(400).json({error:`Cannot move task from ${t.status} to ${status}`});
  const out=await update('caregiver_tasks',t.id,{status,notes:req.body.notes!==undefined?String(req.body.notes).slice(0,2000):t.notes,completed_at:status==='Completed'?new Date().toISOString():t.completed_at});
  const reqStatus=status==='Accepted'?'Assigned':status;
  await update('assistance_requests',t.request_id,{status:reqStatus,completed_at:status==='Completed'?new Date().toISOString():undefined});
  await notifyUsers([await elderlyUserId(t.elderly_id),...(await familyUserIds(t.elderly_id))],'task_status','Care task updated',`Your care task is now ${status}.`,'caregiver_tasks',t.id);
  await audit(req.user.id,'task_status','caregiver_tasks',t.id,`Task ${status}`); res.json({task:await enrich(out)});
}));
export default r;
