import { Router } from 'express';
import { all,get,insert,mapByIds,remove,update } from '../db.js';
import { auth,canManageElderly,elderlyUserId,familyUserIds,notifyUsers,pick,requireFields,scopedAll,wrap,audit } from '../shared.js';
import { futureScheduleError,isValidDate,isValidTime } from '../schedule.js';
const r=Router(); r.use(auth);
const APPT_FIELDS=['provider','location','appointment_date','appointment_time','reason'];
const STATUSES=['Booked','Rescheduled','Cancelled','Completed'];
const isActive=a=>!['Cancelled','Completed'].includes(a.status);
const norm=s=>String(s||'').trim().toLowerCase();
const clean=b=>Object.fromEntries(Object.entries(pick(b,APPT_FIELDS)).map(([k,v])=>[k,String(v??'').trim()]));
const LIMITS={ provider:120, location:200, reason:500 };

// Who may change an appointment: canManageElderly (backend-enforced on every write):
//   elderly -> their own profile only; family -> explicitly linked profiles only;
//   coordinator/admin -> all; caregivers -> view only (no changes).
// Field checks: valid date (YYYY-MM-DD) and time (HH:MM); a new or moved date/time must be in the
// future (Asia/Karachi); text lengths are bounded.
function fieldError(p){
  if(p.provider!==undefined&&!p.provider) return 'Please enter the doctor\'s name.';
  for(const [k,max] of Object.entries(LIMITS)) if(p[k]!==undefined&&p[k].length>max) return `${k==='provider'?'Doctor name':k[0].toUpperCase()+k.slice(1)} is too long (max ${max} characters).`;
  if(p.appointment_date!==undefined&&!isValidDate(p.appointment_date)) return 'Please choose a valid appointment date (YYYY-MM-DD).';
  if(p.appointment_time!==undefined&&!isValidTime(p.appointment_time)) return 'Please choose a valid appointment time (HH:MM, 24-hour).';
  return null;
}
// The same doctor at the same date and time for the same person (and still active) is a duplicate.
async function duplicateOf(a,exceptId=''){
  return (await all('appointments',{elderly_id:a.elderly_id})).find(x=>x.id!==exceptId&&isActive(x)&&x.appointment_date===a.appointment_date&&x.appointment_time===a.appointment_time&&norm(x.provider)===norm(a.provider))||null;
}
// Tell the elderly person and linked family (not the person who made the change). Reminders on the
// dashboards are read from the appointments themselves, so they update without extra records.
async function notifyChange(a,actorId,title,message){
  const ids=[await elderlyUserId(a.elderly_id),...(await familyUserIds(a.elderly_id))].filter(id=>id&&id!==actorId);
  await notifyUsers(ids,'appointment',title,message,'appointments',a.id);
}
const loadManaged=async(req,res)=>{
  const old=await get('appointments',req.params.id); if(!old){ res.status(404).json({error:'Appointment not found'}); return null; }
  if(!await canManageElderly(req.user,old.elderly_id)){ await audit(req.user.id,'authorization_denied','appointments',old.id,{ role:req.user.role, method:req.method }); res.status(403).json({error:'Not allowed'}); return null; }
  return old;
};

// Viewing follows profile read access (incl. assigned caregiver); changes need manage access.
r.get('/appointments',wrap(async(req,res)=>{ let rows=await scopedAll(req.user,'appointments'); if(req.query.elderly_id)rows=rows.filter(x=>x.elderly_id===req.query.elderly_id); rows.sort((a,b)=>`${a.appointment_date} ${a.appointment_time}`.localeCompare(`${b.appointment_date} ${b.appointment_time}`)); const profiles=await mapByIds('elderly_profiles',rows.map(x=>x.elderly_id)); const users=await mapByIds('users',[...profiles.values()].map(p=>p.user_id)); res.json({appointments:rows.map(x=>({...x,elderly_name:users.get(profiles.get(x.elderly_id)?.user_id)?.name||''}))}); }));

r.post('/appointments',wrap(async(req,res)=>{
  const err=requireFields(req.body,['elderly_id','provider','appointment_date','appointment_time']); if(err)return res.status(400).json({error:err});
  if(!await canManageElderly(req.user,req.body.elderly_id)){ await audit(req.user.id,'authorization_denied','appointments',String(req.body.elderly_id),{ role:req.user.role, method:'POST' }); return res.status(403).json({error:'Not allowed'}); }
  const data={...clean(req.body),elderly_id:String(req.body.elderly_id)};
  const bad=fieldError(data)||futureScheduleError(data.appointment_date,data.appointment_time,{what:'Appointment'}); if(bad)return res.status(400).json({error:bad,code:'invalid_appointment'});
  if(await duplicateOf(data)) return res.status(409).json({error:'This appointment already exists (same doctor, date and time).',code:'duplicate_appointment'});
  const a=await insert('appointments',{...data,status:'Booked'});
  await notifyChange(a,req.user.id,'Appointment booked',`${a.provider} on ${a.appointment_date} at ${a.appointment_time}.`);
  await audit(req.user.id,'create','appointments',a.id,{ by_role:req.user.role, elderly_id:a.elderly_id });
  res.status(201).json({appointment:a});
}));

r.put('/appointments/:id',wrap(async(req,res)=>{
  const old=await loadManaged(req,res); if(!old) return;
  const patch=clean(req.body); if(req.body.status!==undefined) patch.status=String(req.body.status);
  if(patch.status&&!STATUSES.includes(patch.status))return res.status(400).json({error:'Invalid appointment status'});
  const bad=fieldError(patch); if(bad)return res.status(400).json({error:bad,code:'invalid_appointment'});
  const next={...old,...patch};
  const moved=next.appointment_date!==old.appointment_date||next.appointment_time!==old.appointment_time;
  if(moved){ const when=futureScheduleError(next.appointment_date,next.appointment_time,{what:'Appointment'}); if(when)return res.status(400).json({error:when,code:'invalid_appointment'}); if(!patch.status&&old.status==='Booked') patch.status='Rescheduled'; }
  if(isActive({status:patch.status||old.status})&&await duplicateOf(next,old.id)) return res.status(409).json({error:'Another appointment with the same doctor, date and time already exists.',code:'duplicate_appointment'});
  const a=await update('appointments',old.id,patch);
  const what=a.status==='Cancelled'&&old.status!=='Cancelled'?'cancelled':moved?'rescheduled':'updated';
  await notifyChange(a,req.user.id,`Appointment ${what}`,`${a.provider} on ${a.appointment_date} at ${a.appointment_time} (${a.status}).`);
  await audit(req.user.id,'update','appointments',a.id,{ change:what, by_role:req.user.role });
  res.json({appointment:a});
}));

r.patch('/appointments/:id/status',wrap(async(req,res)=>{
  const old=await loadManaged(req,res); if(!old) return;
  if(!STATUSES.includes(req.body.status))return res.status(400).json({error:'Invalid appointment status'});
  const next={ status:req.body.status, appointment_date:req.body.appointment_date?String(req.body.appointment_date).trim():old.appointment_date, appointment_time:req.body.appointment_time?String(req.body.appointment_time).trim():old.appointment_time };
  const moved=next.appointment_date!==old.appointment_date||next.appointment_time!==old.appointment_time;
  if(moved){ const when=fieldError(next)||futureScheduleError(next.appointment_date,next.appointment_time,{what:'Appointment'}); if(when)return res.status(400).json({error:when,code:'invalid_appointment'}); }
  const a=await update('appointments',old.id,next);
  if(a.status!==old.status||moved) await notifyChange(a,req.user.id,`Appointment ${a.status.toLowerCase()}`,`${a.provider} on ${a.appointment_date} at ${a.appointment_time}.`);
  await audit(req.user.id,'status','appointments',a.id,`Appointment ${a.status}`);
  res.json({appointment:a});
}));

r.delete('/appointments/:id',wrap(async(req,res)=>{ const old=await loadManaged(req,res); if(!old) return; await remove('appointments',req.params.id); await audit(req.user.id,'delete','appointments',old.id,'Appointment deleted'); res.json({message:'Appointment deleted'}); }));
export default r;
