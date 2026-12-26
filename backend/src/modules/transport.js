import { Router } from 'express';
import { all,get,insert,mapByIds,update } from '../db.js';
import { futureScheduleError } from '../schedule.js';
import { auth,canAccessElderly,canManageElderly,caregiverOf,elderlyUserId,familyUserIds,isStaff,notifyRoles,notifyUsers,pick,requireFields,roles,scopedAll,wrap,audit } from '../shared.js';
const r=Router(); r.use(auth);
const STATUSES=['Submitted','Assigned','In Progress','Completed','Cancelled'];
// Allowed status changes (same status = no change). Completed and Cancelled trips are final.
const TRANSITIONS={Submitted:['Assigned','In Progress','Cancelled'],Assigned:['In Progress','Completed','Cancelled'],'In Progress':['Completed','Cancelled'],Completed:[],Cancelled:[]};
const CAREGIVER_STATUSES=['In Progress','Completed'];
// Adds elderly_name and, when a caregiver is assigned, caregiver_name (trips without a caregiver,
// including older records that only have assigned_provider, get caregiver_name '').
async function enrichAll(rows){
  const profiles=await mapByIds('elderly_profiles',rows.map(t=>t.elderly_id));
  const cgs=await mapByIds('caregivers',rows.map(t=>t.assigned_caregiver_id).filter(Boolean));
  const users=await mapByIds('users',[...[...profiles.values()].map(p=>p.user_id),...[...cgs.values()].map(c=>c.user_id)]);
  return rows.map(t=>{ const p=profiles.get(t.elderly_id); const cg=t.assigned_caregiver_id?cgs.get(t.assigned_caregiver_id):null; return {...t,elderly_name:(p&&users.get(p.user_id)?.name)||'',caregiver_name:(cg&&users.get(cg.user_id)?.name)||''}; });
}
const enrich=async t=>(await enrichAll([t]))[0];
// A caregiver can be assigned only if the profile is approved, the account is active and they are
// not marked offline. Returns { error } or { cg, user }.
async function assignableCaregiver(id){
  const cg=await get('caregivers',String(id)); if(!cg) return { error:'Caregiver not found.' };
  if(cg.status!=='approved') return { error:'This caregiver is not approved yet.' };
  const user=await get('users',cg.user_id); if(!user||user.status!=='active') return { error:'This caregiver\'s account is not active.' };
  if(cg.availability==='offline') return { error:'This caregiver is offline and cannot be assigned right now.' };
  return { cg, user };
}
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
  let patch, assigned=null;
  if(isStaff(req.user)){
    patch=pick(req.body,['assigned_provider','assigned_caregiver_id','status','notes','travel_date','travel_time']);
    // Rescheduling (staff only) follows the same rule as booking: the new date + time must be in the future.
    if(patch.travel_date!==undefined||patch.travel_time!==undefined){
      if(['Completed','Cancelled'].includes(t.status)) return res.status(400).json({error:`A ${t.status.toLowerCase()} trip cannot be rescheduled.`});
      patch.travel_date=String(patch.travel_date??t.travel_date).trim(); patch.travel_time=String(patch.travel_time??t.travel_time).trim();
      const when=futureScheduleError(patch.travel_date,patch.travel_time); if(when) return res.status(400).json({error:when,code:'invalid_schedule'});
    }
    if(patch.assigned_caregiver_id!==undefined){
      if(!patch.assigned_caregiver_id) return res.status(400).json({error:'Please choose a caregiver.'});
      if(['Completed','Cancelled'].includes(t.status)) return res.status(400).json({error:`A ${t.status.toLowerCase()} trip cannot be assigned.`});
      const chosen=await assignableCaregiver(patch.assigned_caregiver_id); if(chosen.error) return res.status(400).json({error:chosen.error,code:'invalid_caregiver'});
      patch.assigned_caregiver_id=chosen.cg.id; assigned=chosen;
    }
  } else {
    const cg=await caregiverOf(req.user); if(!cg||t.assigned_caregiver_id!==cg.id) return res.status(403).json({error:'This trip is not assigned to you'});
    patch=pick(req.body,['status','notes']);
    if(patch.status!==undefined&&patch.status!==t.status&&!CAREGIVER_STATUSES.includes(patch.status)) return res.status(403).json({error:'Caregivers can only start or complete their trip.'});
  }
  if(patch.assigned_provider!==undefined&&['Completed','Cancelled'].includes(t.status)) return res.status(400).json({error:`A ${t.status.toLowerCase()} trip cannot be assigned.`});
  if((patch.assigned_provider||patch.assigned_caregiver_id)&&!patch.status&&t.status==='Submitted')patch.status='Assigned';
  if(patch.status&&!STATUSES.includes(patch.status))return res.status(400).json({error:'Invalid transport status'});
  if(patch.status&&patch.status!==t.status&&!(TRANSITIONS[t.status]||[]).includes(patch.status)) return res.status(400).json({error:`Cannot move a trip from ${t.status} to ${patch.status}.`,code:'invalid_transition'});
  const out=await update('transport_requests',t.id,patch);
  if(assigned) await notifyUsers([assigned.user.id],'transport_assigned','Transport trip assigned',`Trip to ${out.destination} on ${out.travel_date} at ${out.travel_time} (elderly pickup: ${out.pickup_location||'Home'}).`,'transport_requests',t.id);
  await notifyUsers([await elderlyUserId(t.elderly_id),...(await familyUserIds(t.elderly_id))],'transport_status','Transport updated',assigned?`Your trip to ${t.destination} on ${out.travel_date} at ${out.travel_time} has been assigned to caregiver ${assigned.user.name}.`:(patch.travel_date&&(out.travel_date!==t.travel_date||out.travel_time!==t.travel_time))?`Your trip to ${t.destination} is now on ${out.travel_date} at ${out.travel_time} (${out.status}).`:`Your trip to ${t.destination} is now ${out.status}.`,'transport_requests',t.id);
  await audit(req.user.id,assigned?'transport_assign':'update','transport_requests',t.id,assigned?{ caregiver_id:assigned.cg.id, caregiver:assigned.user.name, by_role:req.user.role }:(patch.travel_date&&(out.travel_date!==t.travel_date||out.travel_time!==t.travel_time))?`Transport rescheduled to ${out.travel_date} ${out.travel_time}`:`Transport ${out.status}`); res.json({trip:await enrich(out)});
}));
export default r;
