// Audit fix tests: authorization gaps (contact unlinking, emergency resolve, caregiver task cancel,
// transport status changes), data rules (feedback, medication times, reminders) and frontend wiring.
// Runs on the throwaway legacy server used by the Stage H suites (see run-tests.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const base=process.env.API_BASE||'http://127.0.0.1:4000';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let pass=0,fail=0;
function check(name,cond,extra=''){ if(cond){pass++;console.log('PASS',name);}else{fail++;console.log('FAIL',name,typeof extra==='string'?extra:JSON.stringify(extra));} }
const uniq=Date.now().toString(36);
let ipSeq=1;
class Client{
  constructor(){ this.cookie=''; this.ip=`10.77.${Math.floor(Math.random()*200)}.${ipSeq++}`; }
  async call(p,method='GET',body){
    const res=await fetch(base+p,{method,headers:{'Content-Type':'application/json','X-Requested-With':'CareConnect','X-Forwarded-For':this.ip,...(this.cookie?{Cookie:this.cookie}:{})},body:body?JSON.stringify(body):undefined});
    const set=res.headers.get('set-cookie'); if(set){ const v=set.split(';')[0]; this.cookie=v.endsWith('=')?'':v; }
    const text=await res.text(); let data; try{data=JSON.parse(text)}catch{data=text}
    return {status:res.status,data};
  }
  async login(email,password){ const r=await this.call('/api/auth/login','POST',{email,password}); this.user=r.data.user; return r; }
}
const C={}; for(const [role,pw] of [['admin','admin123'],['coordinator','coordinator123'],['caregiver','caregiver123'],['family','family123'],['elderly','elderly123']]){ C[role]=new Client(); const r=await C[role].login(`${role}@demo.local`,pw); check(`${role} login`,r.status===200,r.data); }
const TZ='Asia/Karachi';
function karachiToday(){ const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value])); return `${p.year}-${p.month}-${p.day}`; }
const addDays=(d,n)=>{ const x=new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate()+n); return x.toISOString().slice(0,10); };
const today=karachiToday();
const pid=((await C.elderly.call('/api/profiles')).data.profiles||[])[0]?.id;
check('demo elderly profile exists',!!pid);
const caregivers=(await C.coordinator.call('/api/caregivers')).data.caregivers||[];
const demoCg=caregivers.find(c=>c.user_id===C.caregiver.user.id||c.user?.id===C.caregiver.user.id);
check('demo caregiver profile exists',!!demoCg);
let r;
const otherEmail=`elderly-${uniq}@audit.test`;
await new Client().call('/api/auth/register','POST',{name:`Unrelated Elderly ${uniq}`,email:otherEmail,password:'AuditPass123!',role:'elderly'});
const other=new Client(); r=await other.login(otherEmail,'AuditPass123!');
check('an unrelated elderly account can sign in',r.status===200,r.data);

// ============ 1. Contacts: only the elderly person or staff may unlink a family account ============
r=await C.elderly.call('/api/contacts','POST',{elderly_id:pid,name:`Linked Son ${uniq}`,relationship:'Son',phone:'03001234567',link_email:'family@demo.local'});
check('elderly can link a family account to a contact',r.status===201&&r.data.contact?.user_id===C.family.user.id,r.data);
const linked=r.data.contact;
r=await C.family.call(`/api/contacts/${linked.id}`,'PUT',{user_id:''});
check('family member cannot unlink a family account (403)',r.status===403,r.data);
r=await C.family.call(`/api/contacts/${linked.id}`,'PUT',{user_id:null});
check('family member cannot unlink with user_id=null either (403)',r.status===403,r.data);
const still=((await C.elderly.call('/api/contacts')).data.contacts||[]).find(c=>c.id===linked.id);
check('the link is unchanged after the rejected unlink',still?.user_id===C.family.user.id,still);
r=await C.family.call(`/api/contacts/${linked.id}`,'PUT',{phone:'03007654321'});
check('family member can still edit ordinary contact details',r.status===200&&r.data.contact?.phone==='03007654321'&&r.data.contact?.user_id===C.family.user.id,r.data);
r=await C.elderly.call(`/api/contacts/${linked.id}`,'PUT',{user_id:''});
check('the elderly person can unlink the family account',r.status===200&&!r.data.contact?.user_id,r.data);

// ============ 2. Tasks: a caregiver cannot cancel (it would cancel the whole request) ============
r=await C.elderly.call('/api/requests','POST',{elderly_id:pid,category:'Shopping',description:`Audit request ${uniq}`,priority:'normal'});
const req1=r.data.request;
r=await C.coordinator.call(`/api/requests/${req1.id}/assign`,'POST',{caregiver_id:demoCg.id});
check('coordinator assigns the request to the demo caregiver',r.status===200&&!!r.data.task?.id,r.data);
const task1=r.data.task;
r=await C.caregiver.call(`/api/tasks/${task1.id}/status`,'PATCH',{action:'cancel'});
check('caregiver cannot cancel a task (403)',r.status===403,r.data);
r=await C.caregiver.call(`/api/tasks/${task1.id}/status`,'PATCH',{action:'Cancelled'});
check('caregiver cannot cancel using the status name either (403)',r.status===403,r.data);
const reqAfter=((await C.elderly.call('/api/requests')).data.requests||[]).find(x=>x.id===req1.id);
check('the elderly person\'s request is NOT cancelled',reqAfter?.status==='Assigned',reqAfter);
r=await C.caregiver.call(`/api/tasks/${task1.id}/status`,'PATCH',{action:'accept'});
check('caregiver can still accept the task',r.status===200&&r.data.task?.status==='Accepted',r.data);

// ============ 3. Feedback: completed requests only, once per person ============
r=await C.elderly.call('/api/feedback','POST',{request_id:req1.id,rating:5,comments:'Too early'});
check('cannot rate a request that is not completed (400)',r.status===400,r.data);
await C.caregiver.call(`/api/tasks/${task1.id}/status`,'PATCH',{action:'start'});
r=await C.caregiver.call(`/api/tasks/${task1.id}/status`,'PATCH',{action:'complete',notes:'Done'});
check('caregiver completes the task',r.status===200&&r.data.task?.status==='Completed',r.data);
r=await C.elderly.call('/api/feedback','POST',{request_id:req1.id,rating:5,comments:'Great help'});
check('can rate a completed request (201)',r.status===201,r.data);
r=await C.elderly.call('/api/feedback','POST',{request_id:req1.id,rating:1,comments:'Second try'});
check('cannot rate the same request twice (409)',r.status===409&&r.data.code==='duplicate_feedback',r.data);
r=await C.family.call('/api/feedback','POST',{request_id:req1.id,rating:4,comments:'From family'});
check('a linked family member can still add their own rating',r.status===201,r.data);

// ============ 4. Emergency: only the assigned caregiver may resolve ============
const cgEmail=`cg-${uniq}@audit.test`;
r=await new Client().call('/api/auth/register','POST',{name:`Audit Caregiver ${uniq}`,email:cgEmail,password:'AuditPass123!',role:'caregiver'});
check('second caregiver registers',r.status===201||r.status===200,r.data);
r=await C.admin.call(`/api/auth/users/${r.data.user.id}/approve`,'POST');
check('admin approves the second caregiver',r.status===200,r.data);
const cg2=new Client(); await cg2.login(cgEmail,'AuditPass123!');
const cg2Row=((await C.coordinator.call('/api/caregivers')).data.caregivers||[]).find(c=>c.user_id===cg2.user?.id||c.user?.id===cg2.user?.id);
check('second caregiver has a caregiver profile',!!cg2Row);
// The demo caregiver is linked to this elderly person through an open task, so it can SEE the alert.
r=await C.elderly.call('/api/requests','POST',{elderly_id:pid,category:'Companionship',description:`Audit link ${uniq}`,priority:'normal'});
await C.coordinator.call(`/api/requests/${r.data.request.id}/assign`,'POST',{caregiver_id:demoCg.id});
r=await C.elderly.call('/api/emergency','POST',{elderly_id:pid,alert_type:'SOS',description:`Audit SOS ${uniq}`});
check('elderly raises an SOS',r.status===201,r.data);
const sos=r.data.alert;
r=await C.coordinator.call(`/api/emergency/${sos.id}/assign`,'POST',{caregiver_id:cg2Row.id});
check('coordinator assigns the SOS to the second caregiver',r.status===200&&r.data.alert?.assigned_caregiver_id===cg2Row.id,r.data);
r=await C.caregiver.call(`/api/emergency/${sos.id}/resolve`,'PATCH',{outcome:'Not mine'});
check('a linked but unassigned caregiver cannot resolve the emergency (403)',r.status===403,r.data);
const alertNow=((await C.coordinator.call('/api/emergency')).data.alerts||[]).find(a=>a.id===sos.id);
check('the emergency is still open',alertNow&&alertNow.status!=='Resolved',alertNow);
r=await cg2.call(`/api/emergency/${sos.id}/resolve`,'PATCH',{outcome:'Assisted safely'});
check('the assigned caregiver can resolve it',r.status===200&&r.data.alert?.status==='Resolved',r.data);

// ============ 5. Medications: reminder time must be HH:MM ============
const med=(over={})=>({elderly_id:pid,name:`Audit Med ${uniq}`,dosage:'1 tab',schedule_time:'08:00',frequency:'Daily',...over});
for(const bad of ['8am','25:00','7:5','abc','']){
  r=await C.elderly.call('/api/medications','POST',med({schedule_time:bad}));
  check(`medication with time "${bad}" is rejected (400)`,r.status===400,r.data);
}
r=await C.elderly.call('/api/medications','POST',med());
check('medication with a valid time is saved (201)',r.status===201,r.data);
const m1=r.data.medication;
r=await C.elderly.call(`/api/medications/${m1.id}`,'PUT',{schedule_time:'9pm'});
check('editing to an invalid time is rejected (400)',r.status===400,r.data);
r=await C.elderly.call(`/api/medications/${m1.id}`,'PUT',{name:'  '});
check('editing to a blank name is rejected (400)',r.status===400,r.data);
r=await C.elderly.call(`/api/medications/${m1.id}`,'PUT',{schedule_time:'21:30'});
check('editing to a valid time works',r.status===200&&r.data.medication?.schedule_time==='21:30',r.data);

// ============ 6. Reminders: completed appointments are not reminders ============
r=await C.elderly.call('/api/appointments','POST',{elderly_id:pid,provider:`Dr. Audit ${uniq}`,location:'Clinic',appointment_date:addDays(today,3),appointment_time:'11:00',reason:'Check'});
check('appointment created',r.status===201,r.data);
const ap=r.data.appointment;
let rem=(await C.elderly.call('/api/reminders')).data.reminders||[];
check('an upcoming booked appointment shows as a reminder',rem.some(x=>x.type==='appointment'&&x.id===ap.id));
r=await C.admin.call(`/api/appointments/${ap.id}/status`,'PATCH',{status:'Completed'});
check('admin marks the appointment completed',r.status===200,r.data);
rem=(await C.elderly.call('/api/reminders')).data.reminders||[];
check('a completed appointment no longer shows as a reminder',!rem.some(x=>x.type==='appointment'&&x.id===ap.id));
check('medication reminders use today\'s Pakistan date',rem.filter(x=>x.type==='medication').every(x=>x.date===today),rem.filter(x=>x.type==='medication').slice(0,2));

// ============ 7. Transport: valid status changes only ============
r=await C.elderly.call('/api/transport','POST',{elderly_id:pid,destination:`Audit Hospital ${uniq}`,pickup_location:'Home',travel_date:addDays(today,5),travel_time:'10:00'});
const trip=r.data.trip;
await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:demoCg.id});
r=await C.caregiver.call(`/api/transport/${trip.id}`,'PATCH',{status:'Cancelled'});
check('assigned caregiver cannot cancel the trip (403)',r.status===403,r.data);
r=await C.caregiver.call(`/api/transport/${trip.id}`,'PATCH',{status:'Submitted'});
check('assigned caregiver cannot move the trip back to Submitted (403)',r.status===403,r.data);
r=await C.caregiver.call(`/api/transport/${trip.id}`,'PATCH',{status:'In Progress'});
check('assigned caregiver can start the trip',r.status===200&&r.data.trip?.status==='In Progress',r.data);
r=await C.caregiver.call(`/api/transport/${trip.id}`,'PATCH',{status:'Completed'});
check('assigned caregiver can complete the trip',r.status===200&&r.data.trip?.status==='Completed',r.data);
r=await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{status:'Assigned'});
check('a completed trip cannot be reopened (400)',r.status===400&&r.data.code==='invalid_transition',r.data);
r=await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{assigned_provider:'Late Driver'});
check('a provider cannot be assigned to a completed trip (400)',r.status===400,r.data);
r=await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{notes:'Follow-up call done'});
check('staff can still add notes to a completed trip',r.status===200&&r.data.trip?.status==='Completed',r.data);

// ============ 8. Complaints ============
const cmp=(over={})=>({category:'Other',subject:`Audit complaint ${uniq} ${Math.random().toString(36).slice(2,7)}`,description:'The helper arrived two hours late without telling us.',...over});
const notifsOf=async(cl)=>((await cl.call('/api/notifications')).data.notifications||[]);
// 8a. Complaints about staff conduct are admin-only.
r=await C.elderly.call('/api/complaints','POST',cmp({category:'Staff Behavior',subject:`Coordinator rude ${uniq}`,description:'The coordinator was rude to me on the phone yesterday.'}));
check('elderly can complain about staff behaviour (201)',r.status===201&&r.data.complaint?.admin_only===true,r.data);
const staffCmp=r.data.complaint;
const coordList=(await C.coordinator.call('/api/complaints')).data.complaints||[];
check('coordinator does NOT see a staff-behaviour complaint in the list',!coordList.some(x=>x.id===staffCmp.id));
r=await C.coordinator.call(`/api/complaints/${staffCmp.id}`);
check('coordinator cannot open a staff-behaviour complaint (403)',r.status===403,r.data);
r=await C.coordinator.call(`/api/complaints/${staffCmp.id}`,'PATCH',{status:'Rejected',resolution_summary:'Nothing happened here.'});
check('coordinator cannot change a staff-behaviour complaint (403)',r.status===403,r.data);
r=await C.coordinator.call(`/api/complaints/${staffCmp.id}/activities`,'POST',{activity_type:'internal_note',message:'peek'});
check('coordinator cannot add notes to a staff-behaviour complaint (403)',r.status===403,r.data);
r=await C.coordinator.call(`/api/complaints?q=${encodeURIComponent(staffCmp.complaint_reference)}`);
check('coordinator search does not find it either',r.status===200&&!(r.data.complaints||[]).length,r.data);
check('coordinator is not notified about it',!(await notifsOf(C.coordinator)).some(n=>String(n.message||'').includes(staffCmp.complaint_reference)));
check('admin is notified about it',(await notifsOf(C.admin)).some(n=>String(n.message||'').includes(staffCmp.complaint_reference)));
check('admin sees it in the list',((await C.admin.call('/api/complaints')).data.complaints||[]).some(x=>x.id===staffCmp.id));
r=await C.admin.call(`/api/complaints/${staffCmp.id}`);
check('admin can open it',r.status===200&&r.data.complaint?.id===staffCmp.id,r.data);
r=await C.admin.call(`/api/complaints/${staffCmp.id}`,'PATCH',{assigned_to:C.coordinator.user.id});
check('it cannot be assigned to a coordinator (400)',r.status===400,r.data);
r=await C.admin.call(`/api/complaints/${staffCmp.id}`,'PATCH',{assigned_to:C.admin.user.id,status:'Under Review'});
check('it can be assigned to an administrator',r.status===200&&r.data.complaint?.assigned_to===C.admin.user.id,r.data);
r=await C.coordinator.call('/api/reports/exports/csv?type=complaints');
check('coordinator complaint export leaves it out',r.status===200&&!String(typeof r.data==='string'?r.data:JSON.stringify(r.data)).includes(staffCmp.complaint_reference),r.status);
r=await C.admin.call('/api/reports/exports/csv?type=complaints');
check('admin complaint export includes it',r.status===200&&String(typeof r.data==='string'?r.data:JSON.stringify(r.data)).includes(staffCmp.complaint_reference),r.status);
const cats=(await C.admin.call('/api/complaint-categories')).data.categories||[];
const sbCat=cats.find(x=>x.name==='Staff Behavior');
r=await C.admin.call(`/api/complaint-categories/${sbCat?.id}`,'PATCH',{name:'Staff Issues'});
check('the Staff Behavior category cannot be renamed (keeps the admin-only rule)',r.status===400,r.data);
// 8b. Double submit.
const once=cmp();
const [d1,d2]=await Promise.all([C.elderly.call('/api/complaints','POST',once),C.elderly.call('/api/complaints','POST',once)]);
const okCount=[d1,d2].filter(x=>x.status===201).length;
r=await C.elderly.call('/api/complaints','POST',once);
check('sending the same complaint again is refused (409)',r.status===409&&r.data.code==='duplicate_complaint',r.data);
check('a double click creates at most one complaint',okCount>=1&&((await C.elderly.call('/api/complaints')).data.complaints||[]).filter(x=>x.subject===once.subject).length===1,{okCount});
// 8c. Draft findings, staff names, required reasons.
r=await C.elderly.call('/api/complaints','POST',cmp());
const nc=r.data.complaint;
r=await C.coordinator.call(`/api/complaints/${nc.id}`,'PATCH',{assigned_to:C.coordinator.user.id,status:'Under Review',resolution_summary:`DRAFT-FINDING-${uniq}`});
check('coordinator accepts and writes draft findings',r.status===200,r.data);
r=await C.elderly.call(`/api/complaints/${nc.id}`);
check('elderly does NOT see draft findings while Under Review',r.status===200&&r.data.complaint.resolution_summary===''&&!JSON.stringify(r.data).includes(`DRAFT-FINDING-${uniq}`),r.data.complaint);
check('elderly sees "Care Team", not the staff member\'s name',r.data.complaint.assigned_to_name==='Care Team'&&!JSON.stringify(r.data).includes(C.coordinator.user.name),r.data);
const listEntry=((await C.elderly.call('/api/complaints')).data.complaints||[]).find(x=>x.id===nc.id);
check('draft findings are hidden in the elderly list too',listEntry&&listEntry.resolution_summary==='',listEntry);
r=await C.coordinator.call(`/api/complaints/${nc.id}`);
check('staff still see the assignee name and the draft',r.data.complaint.assigned_to_name===C.coordinator.user.name&&r.data.complaint.resolution_summary===`DRAFT-FINDING-${uniq}`);
// 8d. Replies.
await C.coordinator.call(`/api/complaints/${nc.id}/activities`,'POST',{activity_type:'info_requested',message:'Which day was it?'});
r=await C.elderly.call(`/api/complaints/${nc.id}/replies`,'POST',{message:'It was last Tuesday morning.'});
check('elderly can reply to the care team (201)',r.status===201&&r.data.activity?.activity_type==='user_reply',r.data);
r=await C.coordinator.call(`/api/complaints/${nc.id}`);
check('staff see the reply in the timeline',(r.data.activities||[]).some(a=>a.activity_type==='user_reply'&&a.message==='It was last Tuesday morning.'));
check('the assigned coordinator is notified of the reply',(await notifsOf(C.coordinator)).some(n=>n.type==='complaint_reply'&&String(n.message).includes(nc.complaint_reference)));
r=await C.family.call(`/api/complaints/${nc.id}/replies`,'POST',{message:'I can confirm, I was there.'});
check('linked family can reply too (201)',r.status===201,r.data);
r=await C.elderly.call(`/api/complaints/${nc.id}/replies`,'POST',{message:' '});
check('an empty reply is refused (400)',r.status===400);
r=await C.caregiver.call(`/api/complaints/${nc.id}/replies`,'POST',{message:'caregiver reply'});
check('caregiver cannot reply (403)',r.status===403);
r=await C.coordinator.call(`/api/complaints/${nc.id}/replies`,'POST',{message:'staff use notes instead'});
check('staff use notes, not the reply route (403)',r.status===403);
r=await other.call(`/api/complaints/${nc.id}/replies`,'POST',{message:'not my complaint'});
check('an unrelated elderly user cannot reply (403)',r.status===403,r.data);
// Required reasons.
r=await C.coordinator.call(`/api/complaints/${nc.id}`,'PATCH',{status:'Resolved',resolution_summary:''});
check('cannot resolve without a reason (400)',r.status===400&&r.data.code==='reason_required',r.data);
r=await C.coordinator.call(`/api/complaints/${nc.id}`,'PATCH',{status:'Rejected',resolution_summary:'  '});
check('cannot reject without a reason (400)',r.status===400&&r.data.code==='reason_required',r.data);
r=await C.elderly.call('/api/complaints','POST',cmp());
const nc2=r.data.complaint;
r=await C.coordinator.call(`/api/complaints/${nc2.id}`,'PATCH',{status:'Closed'});
check('cannot close an undecided complaint without a reason (400)',r.status===400&&r.data.code==='reason_required',r.data);
r=await C.coordinator.call(`/api/complaints/${nc.id}`,'PATCH',{status:'Resolved',resolution_summary:'We spoke to the helper and changed the schedule.'});
check('can resolve with a reason',r.status===200&&r.data.complaint.status==='Resolved',r.data);
r=await C.elderly.call(`/api/complaints/${nc.id}`);
check('elderly sees the reason once resolved',r.data.complaint.resolution_summary==='We spoke to the helper and changed the schedule.',r.data.complaint);
r=await C.coordinator.call(`/api/complaints/${nc.id}`,'PATCH',{status:'Closed'});
check('a resolved complaint can still be closed without retyping the reason',r.status===200&&r.data.complaint.status==='Closed',r.data);
r=await C.elderly.call(`/api/complaints/${nc.id}/replies`,'POST',{message:'One more thing'});
check('no replies on a closed complaint (400)',r.status===400,r.data);

// ============ 9. Frontend wiring ============
const appSrc=fs.readFileSync(path.join(root,'frontend','src','App.jsx'),'utf8');
const authSrc=fs.readFileSync(path.join(root,'frontend','src','components','AuthPage.jsx'),'utf8');
check('forgot-password Step 1 offers "I already have a code" (keeps an admin-issued code)',/I already have a code/.test(authSrc)&&/function enterExistingCode\(/.test(authSrc));
check('"I already have a code" does not request a new code',(()=>{ const m=authSrc.match(/function enterExistingCode\(\)[\s\S]*?\n  \}/); return !!m&&!/forgot-password/.test(m[0])&&/setResetStep\(2\)/.test(m[0]); })());
check('availability box loads the caregiver\'s saved value',/function Availability\(\{user\}\)/.test(appSrc)&&/<Availability user=\{user\}\/>/.test(appSrc));
check('medication "Edit time" checks HH:MM before saving',/Please enter the time as HH:MM \(24-hour\)/.test(appSrc));
for(const label of ['Edit time','Delete','Assign provider','Start trip','Complete','Cancel','Mark all read','Mark read','Save settings','Add category']){
  const i=appSrc.indexOf(`}}>${label}</button>`); const j=appSrc.indexOf(`}}}>${label}</button>`); const k=Math.max(i,j);
  const start=appSrc.lastIndexOf('onClick=',k);
  check(`"${label}" button shows errors instead of failing silently`,k>0&&/catch\(e\)\{alert\(e\.message\);\}/.test(appSrc.slice(start,k+10)));
}
const cmpSrc=fs.readFileSync(path.join(root,'frontend','src','components','Complaints.jsx'),'utf8');
check('complaint form blocks a double click',/if \(submittingRef\.current\) return;/.test(cmpSrc));
check('elderly/family complaint view has a reply box',/\/api\/complaints\/\$\{c\.id\}\/replies/.test(cmpSrc)&&/Send reply/.test(cmpSrc));
check('staff must write a reason before resolving/rejecting',/Please write a resolution summary or reason before marking this complaint/.test(cmpSrc));
check('admin-only complaints can only be assigned to administrators in the UI',/!c\.admin_only \|\| s\.role === 'admin'/.test(cmpSrc));

console.log(`\nAUDIT FIX TESTS: ${pass} passed, ${fail} failed, ${pass+fail} total`);
process.exit(fail?1:0);
