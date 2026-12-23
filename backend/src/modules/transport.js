import { Router } from 'express';
import { all,get,insert,mapByIds,update } from '../db.js';
import { futureScheduleError } from '../schedule.js';
import { auth,canAccessElderly,canManageElderly,caregiverOf,elderlyUserId,familyUserIds,isStaff,notifyRoles,notifyUsers,pick,requireFields,roles,scopedAll,wrap,audit } from '../shared.js';
const r=Router(); r.use(auth);
const STATUSES=['Submitted','Assigned','In Progress','Completed','Cancelled'];
async function enrich(t){ const p=await get('elderly_profiles',t.elderly_id); const eu=p?await get('users',p.user_id):null; return {...t,elderly_name:eu?.name||''}; }
async function enrichAll(rows){ const profiles=await mapByIds('elderly_profiles',rows.map(t=>t.elderly_id)); const users=await mapByIds('users',[...profiles.values()].map(p=>p.user_id)); return rows.map(t=>{ const p=profiles.get(t.elderly_id); const eu=p?users.get(p.user_id):null; return {...t,elderly_name:eu?.name||''}; }); }
r.get('/transport',wrap(async(req,res)=>{
  let rows;
  if(req.user.role==='caregiver'){ const cg=await caregiverOf(req.user); rows=cg?await all('transport_requests',{assigned_caregiver_id:cg.id}):[]; }
  else rows=await scopedAll(req.user,'transport_requests');
  res.json({trips:await enrichAll(rows)});
}));
r.post('/transport',roles('elderly','family','admin','coordinator'),wrap(async(req,res)=>{ const err=requireFields(req.body,['elderly_id','destination','travel_date','travel_time']); if(err)return res.status(400).json({error:err}); const when=futureScheduleError(String(req.body.travel_date).trim(),String(req.body.travel_time).trim()); if(when)return res.status(400).json({error:when,code:'invalid_schedule'}); if(!await canManageElderly(req.user,req.body.elderly_id))return res.status(403).json({error:'Not allowed'}); const t=await insert('transport_requests',{...pick(req.body,['elderly_id','destination','pickup_location','notes']),travel_date:String(req.body.travel_date).trim(),travel_time:String(req.body.travel_time).trim(),requested_by:req.user.id,status:'Submitted'}); await notifyRoles(['coordinator','admin'],'transport','New transport request',`Trip to ${t.destination} on ${t.travel_date} at ${t.travel_time}.`,'transport_requests',t.id); await audit(req.user.id,'create','transport_requests',t.id,'Transport requested'); res.status(201).json({trip:await enrich(t)}); }));
// Staff assign and manage trips. An assigned caregiver may update only the status/notes of their own trip.
r.patch('/transport/:id',roles('coordinator','admin','caregiver'),wrap(async(req,res)=>{
  const t=await get('transport_requests',req.params.id); if(!t)return res.status(404).json({error:'Transport request not found'});
  let patch;
  if(isStaff(req.user)){
    patch=pick(req.body,['assigned_provider','assigned_caregiver_id','status','notes','travel_date','travel_time']);
    // Rescheduling (staff only) follows the same rule as booking: the new date + time must be in the future.
    if(patch.travel_date!==undefined||patch.travel_time!==undefined){
      if(['Completed','Cancelled'].includes(t.status)) return res.status(400).json({error:`A ${t.status.toLowerCase()} trip cannot be rescheduled.`});
      patch.travel_date=String(patch.travel_date??t.travel_date).trim(); patch.travel_time=String(patch.travel_time??t.travel_time).trim();
      const when=futureScheduleError(patch.travel_date,patch.travel_time); if(when) return res.status(400).json({error:when,code:'invalid_schedule'});
    }
    if(patch.assigned_caregiver_id){ const cg=await get('caregivers',patch.assigned_caregiver_id); if(!cg||cg.status!=='approved')return res.status(400).json({error:'Caregiver not found or not approved'}); }
  } else {
    const cg=await caregiverOf(req.user); if(!cg||t.assigned_caregiver_id!==cg.id) return res.status(403).json({error:'This trip is not assigned to you'});
    patch=pick(req.body,['status','notes']);
  }
  if((patch.assigned_provider||patch.assigned_caregiver_id)&&!patch.status&&t.status==='Submitted')patch.status='Assigned';
  if(patch.status&&!STATUSES.includes(patch.status))return res.status(400).json({error:'Invalid transport status'});
  const out=await update('transport_requests',t.id,patch);
  if(patch.assigned_caregiver_id){ const cg=await get('caregivers',patch.assigned_caregiver_id); await notifyUsers([cg?.user_id],'transport_assigned','Transport trip assigned',`Trip to ${t.destination} on ${t.travel_date} at ${t.travel_time}.`,'transport_requests',t.id); }
  await notifyUsers([await elderlyUserId(t.elderly_id),...(await familyUserIds(t.elderly_id))],'transport_status','Transport updated',(patch.travel_date&&(out.travel_date!==t.travel_date||out.travel_time!==t.travel_time))?`Your trip to ${t.destination} is now on ${out.travel_date} at ${out.travel_time} (${out.status}).`:`Your trip to ${t.destination} is now ${out.status}.`,'transport_requests',t.id);
  await audit(req.user.id,'update','transport_requests',t.id,(patch.travel_date&&(out.travel_date!==t.travel_date||out.travel_time!==t.travel_time))?`Transport rescheduled to ${out.travel_date} ${out.travel_time}`:`Transport ${out.status}`); res.json({trip:await enrich(out)});
}));
export default r;
