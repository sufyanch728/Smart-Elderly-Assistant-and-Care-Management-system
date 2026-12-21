import { Router } from 'express';
import { all,get,insert,one,update } from '../db.js';
import { auth,notifyUsers,roles,scopeRows,wrap,audit } from '../shared.js';
const r=Router(); r.use(auth);
r.get('/notifications',wrap(async(req,res)=>res.json({notifications:await all('notifications',{user_id:req.user.id})})));
r.patch('/notifications/:id/read',wrap(async(req,res)=>{ const n=await get('notifications',req.params.id); if(!n||n.user_id!==req.user.id)return res.status(404).json({error:'Notification not found'}); res.json({notification:await update('notifications',n.id,{status:'read'})}); }));
r.post('/notifications/read-all',wrap(async(req,res)=>{ const rows=await all('notifications',{user_id:req.user.id}); for(const n of rows) if(n.status!=='read') await update('notifications',n.id,{status:'read'}); res.json({message:'All notifications marked read'}); }));
r.get('/notification-preferences',wrap(async(req,res)=>{ let p=await one('notification_preferences',{user_id:req.user.id}); if(!p)p=await insert('notification_preferences',{user_id:req.user.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'}); res.json({preferences:p}); }));
r.put('/notification-preferences',wrap(async(req,res)=>{ let p=await one('notification_preferences',{user_id:req.user.id}); if(!p)p=await insert('notification_preferences',{user_id:req.user.id}); const patch={}; for(const k of ['request_updates','medication_reminders','appointment_reminders','emergency_alerts','transport_updates']) if(req.body[k]!==undefined)patch[k]=String(req.body[k]); res.json({preferences:await update('notification_preferences',p.id,patch)}); }));
r.get('/reminders',wrap(async(req,res)=>{
  const meds=await scopeRows(req.user,await all('medications')); const appts=await scopeRows(req.user,await all('appointments'));
  const today=new Date().toISOString().slice(0,10);
  res.json({reminders:[
    ...meds.filter(m=>m.reminder_status==='active').map(m=>({type:'medication',id:m.id,title:`Medicine: ${m.name}`,detail:`${m.dosage} at ${m.schedule_time}`,date:today,time:m.schedule_time,elderly_id:m.elderly_id})),
    ...appts.filter(a=>a.status!=='Cancelled'&&a.appointment_date>=today).map(a=>({type:'appointment',id:a.id,title:`Appointment: ${a.provider}`,detail:`${a.location||''} ${a.reason||''}`,date:a.appointment_date,time:a.appointment_time,elderly_id:a.elderly_id}))
  ].sort((a,b)=>`${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))});
}));
// System-wide job: coordinators/admins only.
r.post('/scheduler/run',roles('coordinator','admin'),wrap(async(req,res)=>{
  // Creates today's in-app reminder notifications once per user/ref/day.
  const today=new Date().toISOString().slice(0,10); let created=0;
  const existing=await all('notifications');
  const meds=(await all('medications')).filter(m=>m.reminder_status==='active');
  for(const m of meds){ const p=await get('elderly_profiles',m.elderly_id); if(!p)continue; const ref=`${m.id}:${today}`;
    if(!existing.some(n=>n.user_id===p.user_id&&n.ref_id===ref)){ await notifyUsers([p.user_id],'medication_reminder','Medication reminder',`Take ${m.name} (${m.dosage}) at ${m.schedule_time}.`,'medications',ref); created++; } }
  const appts=(await all('appointments')).filter(a=>a.appointment_date===today&&a.status!=='Cancelled');
  for(const a of appts){ const p=await get('elderly_profiles',a.elderly_id); if(!p)continue; const ref=`${a.id}:${today}`;
    if(!existing.some(n=>n.user_id===p.user_id&&n.ref_id===ref)){ await notifyUsers([p.user_id],'appointment_reminder','Appointment today',`${a.provider} at ${a.appointment_time}.`,'appointments',ref); created++; } }
  await audit(req.user.id,'scheduler_run','notifications','','Reminder scheduler run');
  res.json({message:'Reminder scheduler completed',created});
}));
export default r;
