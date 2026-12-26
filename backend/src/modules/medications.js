import { Router } from 'express';
import { all,allIn,get,insert,remove,update } from '../db.js';
import { auth,canAccessElderly,canManageElderly,familyUserIds,notifyUsers,pick,requireFields,scopedAll,wrap,audit } from '../shared.js';
import { isValidDate,isValidTime } from '../schedule.js';
const r=Router(); r.use(auth);
const MED_FIELDS=['name','dosage','schedule_time','frequency','start_date','end_date','reminder_status'];
// Reminder time must be HH:MM (24-hour); name/dosage cannot be blanked; dates must be real dates.
function medError(p){
  for(const k of ['name','dosage']) if(p[k]!==undefined&&!String(p[k]).trim()) return `Please enter the medicine ${k==='name'?'name':'dosage'}.`;
  if(p.schedule_time!==undefined&&!isValidTime(String(p.schedule_time).trim())) return 'Please enter the reminder time as HH:MM (24-hour), for example 08:00.';
  for(const k of ['start_date','end_date']) if(p[k]&&!isValidDate(String(p[k]).trim())) return 'Please enter dates as YYYY-MM-DD.';
  if(p.reminder_status!==undefined&&!['active','paused','stopped'].includes(p.reminder_status)) return 'Invalid reminder status';
  return null;
}
// Viewing: anyone with read access to the elderly profile (incl. their assigned caregiver).
// Adding/changing/deleting: elderly self, linked family, coordinator, admin.
r.get('/medications',wrap(async(req,res)=>{ let rows=await scopedAll(req.user,'medications'); if(req.query.elderly_id)rows=rows.filter(x=>x.elderly_id===req.query.elderly_id); const records=await allIn('medication_records','medication_id',rows.map(m=>m.id)); res.json({medications:rows.map(m=>({...m,last_record:records.find(x=>x.medication_id===m.id)||null}))}); }));
r.post('/medications',wrap(async(req,res)=>{ const err=requireFields(req.body,['elderly_id','name','dosage','schedule_time']); if(err)return res.status(400).json({error:err}); if(!await canManageElderly(req.user,req.body.elderly_id))return res.status(403).json({error:'Not allowed'}); const bad=medError(req.body); if(bad)return res.status(400).json({error:bad}); const m=await insert('medications',{frequency:'Daily',reminder_status:'active',...pick(req.body,MED_FIELDS),elderly_id:req.body.elderly_id}); await audit(req.user.id,'create','medications',m.id,'Medication added'); res.status(201).json({medication:m}); }));
r.put('/medications/:id',wrap(async(req,res)=>{ const old=await get('medications',req.params.id); if(!old)return res.status(404).json({error:'Medication not found'}); if(!await canManageElderly(req.user,old.elderly_id))return res.status(403).json({error:'Not allowed'}); const fields=pick(req.body,MED_FIELDS); const bad=medError(fields); if(bad)return res.status(400).json({error:bad}); const m=await update('medications',old.id,fields); await audit(req.user.id,'update','medications',m.id,'Medication updated'); res.json({medication:m}); }));
r.delete('/medications/:id',wrap(async(req,res)=>{ const old=await get('medications',req.params.id); if(!old)return res.status(404).json({error:'Medication not found'}); if(!await canManageElderly(req.user,old.elderly_id))return res.status(403).json({error:'Not allowed'}); await remove('medications',req.params.id); await audit(req.user.id,'delete','medications',old.id,'Medication deleted'); res.json({message:'Medication deleted'}); }));
r.post('/medications/:id/record',wrap(async(req,res)=>{ const m=await get('medications',req.params.id); if(!m)return res.status(404).json({error:'Medication not found'}); if(!await canAccessElderly(req.user,m.elderly_id))return res.status(403).json({error:'Not allowed'}); const status=req.body.status||'taken'; if(!['taken','skipped'].includes(status))return res.status(400).json({error:'Status must be taken or skipped'}); const rec=await insert('medication_records',{medication_id:m.id,elderly_id:m.elderly_id,status,recorded_by:req.user.id,recorded_at:new Date().toISOString()}); await notifyUsers(await familyUserIds(m.elderly_id),'medication','Medication update',`${m.name} was marked ${status}.`,'medications',m.id); await audit(req.user.id,'medication_record','medications',m.id,`Marked ${status}`); res.status(201).json({record:rec}); }));
r.get('/medication-records',wrap(async(req,res)=>{ res.json({records:await scopedAll(req.user,'medication_records')}); }));
export default r;
