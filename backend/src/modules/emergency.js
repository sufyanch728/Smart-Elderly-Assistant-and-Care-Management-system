import { Router } from 'express';
import { all,get,insert,update } from '../db.js';
import { auth,assignedCaregiverUserIds,canAccessElderly,canManageElderly,familyUserIds,notifyRoles,notifyUsers,requireFields,roles,scopeRows,wrap,audit } from '../shared.js';
const r=Router(); r.use(auth);
async function enrich(a){ const p=await get('elderly_profiles',a.elderly_id); const eu=p?await get('users',p.user_id):null; const deliveries=await all('emergency_notifications',{alert_id:a.id}); deliveries.sort((x,y)=>Number(x.priority)-Number(y.priority)); return {...a,elderly_name:eu?.name||'',address:p?.address||'',emergency_notes:p?.emergency_notes||'',deliveries}; }
// Alerts are visible to anyone with read access to the elderly profile (incl. assigned caregivers).
r.get('/emergency',wrap(async(req,res)=>{ const rows=await scopeRows(req.user,await all('emergency_alerts')); res.json({alerts:await Promise.all(rows.map(enrich))}); }));
r.post('/emergency',roles('elderly','family','admin','coordinator'),wrap(async(req,res)=>{
  const err=requireFields(req.body,['elderly_id']); if(err)return res.status(400).json({error:err});
  if(!await canManageElderly(req.user,req.body.elderly_id))return res.status(403).json({error:'Not allowed'});
  // Record first, then notify contacts in priority order.
  const alert=await insert('emergency_alerts',{elderly_id:req.body.elderly_id,alert_type:String(req.body.alert_type||'SOS').slice(0,50),description:String(req.body.description||'Emergency help requested from SOS button.').slice(0,1000),status:'Active'});
  const contacts=(await all('family_members',{elderly_id:req.body.elderly_id})).filter(c=>c.is_emergency_contact==='true').sort((a,b)=>Number(a.priority||99)-Number(b.priority||99));
  for(const c of contacts) await insert('emergency_notifications',{alert_id:alert.id,family_member_id:c.id,contact_name:c.name,phone:c.phone,priority:c.priority,delivery_status:c.user_id?'in-app notification created':'recorded - no app account'});
  await notifyUsers(await familyUserIds(req.body.elderly_id),'emergency','EMERGENCY SOS',alert.description,'emergency_alerts',alert.id);
  // Staff always; caregivers only if currently assigned to this person (not every caregiver).
  await notifyRoles(['coordinator','admin'],'emergency','EMERGENCY SOS',alert.description,'emergency_alerts',alert.id);
  await notifyUsers(await assignedCaregiverUserIds(req.body.elderly_id),'emergency','EMERGENCY SOS',alert.description,'emergency_alerts',alert.id);
  await audit(req.user.id,'sos','emergency_alerts',alert.id,'Emergency alert recorded and contacts notified in priority order');
  res.status(201).json({alert:await enrich(alert)});
}));
r.patch('/emergency/:id/resolve',roles('caregiver','coordinator','admin','family'),wrap(async(req,res)=>{
  const a=await get('emergency_alerts',req.params.id); if(!a)return res.status(404).json({error:'Alert not found'});
  if(!await canAccessElderly(req.user,a.elderly_id))return res.status(403).json({error:'Not allowed to resolve this alert'});
  if(a.status==='Resolved')return res.status(400).json({error:'Alert is already resolved'});
  const out=await update('emergency_alerts',a.id,{status:'Resolved',outcome:String(req.body.outcome||'Help reached and situation is safe.').slice(0,1000),resolved_at:new Date().toISOString(),resolved_by:req.user.id});
  await notifyUsers(await familyUserIds(a.elderly_id),'emergency_resolved','Emergency resolved',out.outcome,'emergency_alerts',a.id);
  await audit(req.user.id,'resolve','emergency_alerts',a.id,out.outcome); res.json({alert:await enrich(out)});
}));
export default r;
