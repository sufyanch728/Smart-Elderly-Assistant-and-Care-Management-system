import { Router } from 'express';
import { all,get,insert,mapByIds,one,update } from '../db.js';
import { auth,canAccessElderly,canManageElderly,caregiverOf,elderlyUserId,familyUserIds,isStaff,notifyRoles,notifyUsers,pick,requireFields,roles,scopedAll,wrap,audit } from '../shared.js';
const r=Router(); r.use(auth);
const PRIORITIES=['low','normal','high','urgent'];
async function enrich(req){ const p=await get('elderly_profiles',req.elderly_id); const eu=p?await get('users',p.user_id):null; let cg=null,cgu=null; if(req.assigned_caregiver_id){cg=await get('caregivers',req.assigned_caregiver_id); if(cg)cgu=await get('users',cg.user_id);} return {...req,elderly_name:eu?.name||'',caregiver_name:cgu?.name||''}; }
// List version of enrich(): same output, but looks up profiles/caregivers/users in batches.
async function enrichAll(rows){
  const [profiles,cgs]=await Promise.all([mapByIds('elderly_profiles',rows.map(x=>x.elderly_id)),mapByIds('caregivers',rows.map(x=>x.assigned_caregiver_id))]);
  const users=await mapByIds('users',[...[...profiles.values()].map(p=>p.user_id),...[...cgs.values()].map(c=>c.user_id)]);
  return rows.map(x=>{ const p=profiles.get(x.elderly_id); const eu=p?users.get(p.user_id):null; const cg=x.assigned_caregiver_id?cgs.get(x.assigned_caregiver_id):null; const cgu=cg?users.get(cg.user_id):null; return {...x,elderly_name:eu?.name||'',caregiver_name:cgu?.name||''}; });
}
// Caregivers see only requests assigned to them; elderly/family only their linked profiles.
async function canReadRequest(user,row){
  if(user.role==='caregiver'){ const cg=await caregiverOf(user); return !!cg&&row.assigned_caregiver_id===cg.id; }
  return canAccessElderly(user,row.elderly_id);
}
r.get('/requests',wrap(async(req,res)=>{
  let rows;
  if(req.user.role==='caregiver'){ const cg=await caregiverOf(req.user); rows=cg?await all('assistance_requests',{assigned_caregiver_id:cg.id}):[]; }
  else rows=await scopedAll(req.user,'assistance_requests');
  if(req.query.status)rows=rows.filter(x=>x.status===req.query.status);
  res.json({requests:await enrichAll(rows)});
}));
r.get('/requests/:id',wrap(async(req,res)=>{ const row=await get('assistance_requests',req.params.id); if(!row)return res.status(404).json({error:'Request not found'}); if(!await canReadRequest(req.user,row))return res.status(403).json({error:'Not allowed'}); res.json({request:await enrich(row)}); }));
r.post('/requests',roles('elderly','family','admin','coordinator'),wrap(async(req,res)=>{
  const err=requireFields(req.body,['elderly_id','category','description']); if(err)return res.status(400).json({error:err});
  if(!await canManageElderly(req.user,req.body.elderly_id))return res.status(403).json({error:'Not allowed for this elderly profile'});
  const priority=req.body.priority||'normal'; if(!PRIORITIES.includes(priority))return res.status(400).json({error:'Invalid priority'});
  const row=await insert('assistance_requests',{...pick(req.body,['elderly_id','category','description']),priority,requested_by:req.user.id,status:'Submitted'});
  await notifyRoles(['coordinator','admin'],'request','New assistance request',`${row.category}: ${row.description}`,'assistance_requests',row.id);
  await audit(req.user.id,'create','assistance_requests',row.id,'Request submitted'); res.status(201).json({request:await enrich(row)});
}));
// Coordinators/admins run the workflow. The elderly person or a linked family member may only
// cancel a request that has not started. Caregivers change progress through their task instead.
r.patch('/requests/:id/status',wrap(async(req,res)=>{
  const row=await get('assistance_requests',req.params.id); if(!row)return res.status(404).json({error:'Request not found'});
  const staff=isStaff(req.user);
  if(!staff){
    if(!['elderly','family'].includes(req.user.role)||!await canManageElderly(req.user,row.elderly_id)) return res.status(403).json({error:'Not allowed to change this request'});
    if(req.body.status!=='Cancelled') return res.status(403).json({error:'You can only cancel your own request'});
    if(req.body.priority!==undefined) return res.status(403).json({error:'Only a coordinator can change priority'});
  }
  const allowed={Submitted:['Assigned','Cancelled'],Assigned:['In Progress','Cancelled'], 'In Progress':['Completed','Cancelled'],Completed:[],Cancelled:[]};
  if(req.body.status&&!allowed[row.status]?.includes(req.body.status))return res.status(400).json({error:`Cannot move request from ${row.status} to ${req.body.status}`});
  if(!staff&&row.status==='In Progress') return res.status(403).json({error:'This request is already in progress. Contact the coordinator to cancel it.'});
  if(req.body.priority!==undefined&&!PRIORITIES.includes(req.body.priority))return res.status(400).json({error:'Invalid priority'});
  const status=req.body.status||row.status;
  const out=await update('assistance_requests',row.id,{status,priority:req.body.priority||row.priority,completed_at:status==='Completed'?new Date().toISOString():row.completed_at});
  if(status==='Cancelled'){ for(const t of await all('caregiver_tasks',{request_id:row.id})) if(!['Completed','Cancelled'].includes(t.status)) await update('caregiver_tasks',t.id,{status:'Cancelled'}); }
  await notifyUsers([await elderlyUserId(row.elderly_id),...(await familyUserIds(row.elderly_id))],'request_status','Request status updated',`Your ${row.category} request is now ${out.status}.`,'assistance_requests',row.id);
  await audit(req.user.id,'status','assistance_requests',row.id,`Status ${out.status}`); res.json({request:await enrich(out)});
}));
r.post('/requests/:id/assign',roles('coordinator','admin'),wrap(async(req,res)=>{
  const err=requireFields(req.body,['caregiver_id']); if(err)return res.status(400).json({error:err});
  const row=await get('assistance_requests',req.params.id); if(!row)return res.status(404).json({error:'Request not found'});
  if(!['Submitted','Assigned'].includes(row.status))return res.status(400).json({error:`Cannot assign a request in ${row.status} status`});
  const cg=await get('caregivers',req.body.caregiver_id); if(!cg)return res.status(404).json({error:'Caregiver not found'});
  const cgUser=await get('users',cg.user_id);
  if(cg.status!=='approved'||cgUser?.status!=='active'||cgUser?.role!=='caregiver') return res.status(400).json({error:'Caregiver is not approved and active'});
  const out=await update('assistance_requests',row.id,{assigned_caregiver_id:cg.id,status:'Assigned'});
  let task=(await all('caregiver_tasks',{request_id:row.id}))[0];
  if(task) task=await update('caregiver_tasks',task.id,{caregiver_id:cg.id,status:'Assigned',description:row.description});
  else task=await insert('caregiver_tasks',{request_id:row.id,caregiver_id:cg.id,elderly_id:row.elderly_id,description:row.description,status:'Assigned',notes:''});
  await notifyUsers([cg.user_id],'task_assigned','New task assigned',`${row.category}: ${row.description}`,'caregiver_tasks',task.id);
  await notifyUsers([await elderlyUserId(row.elderly_id),...(await familyUserIds(row.elderly_id))],'request_status','Caregiver assigned',`A caregiver has been assigned to your ${row.category} request.`,'assistance_requests',row.id);
  await audit(req.user.id,'assign','assistance_requests',row.id,`Assigned caregiver ${cg.id}`); res.json({request:await enrich(out),task});
}));
r.get('/categories',wrap(async(req,res)=>res.json({categories:await all('service_categories')})));
r.post('/categories',roles('admin'),wrap(async(req,res)=>{ const err=requireFields(req.body,['name']); if(err)return res.status(400).json({error:err}); const c=await insert('service_categories',{is_active:'true',...pick(req.body,['name','description','is_active'])}); await audit(req.user.id,'create','service_categories',c.id,`Category ${c.name}`); res.status(201).json({category:c}); }));
r.patch('/categories/:id',roles('admin'),wrap(async(req,res)=>{ if(!await get('service_categories',req.params.id))return res.status(404).json({error:'Category not found'}); const c=await update('service_categories',req.params.id,pick(req.body,['name','description','is_active'])); await audit(req.user.id,'update','service_categories',c.id,`Category ${c.name}`); res.json({category:c}); }));
export default r;
