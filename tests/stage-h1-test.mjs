// Stage H.1 tests: elderly/family appointment management (with backend ownership checks),
// "Coordinator" registration label, and caregiver assignment for transport trips.
// Runs on the throwaway legacy server used by the Stage H suite (see run-tests.mjs).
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
  constructor(){ this.cookie=''; this.ip=`10.88.${Math.floor(Math.random()*200)}.${ipSeq++}`; }
  async call(p,method='GET',body){
    const res=await fetch(base+p,{method,headers:{'Content-Type':'application/json','X-Requested-With':'CareConnect','X-Forwarded-For':this.ip,...(this.cookie?{Cookie:this.cookie}:{})},body:body?JSON.stringify(body):undefined});
    const set=res.headers.get('set-cookie'); if(set){ const v=set.split(';')[0]; this.cookie=v.endsWith('=')?'':v; }
    const text=await res.text(); let data; try{data=JSON.parse(text)}catch{data=text}
    return {status:res.status,data};
  }
  async login(email,password){ const r=await this.call('/api/auth/login','POST',{email,password}); this.user=r.data.user; return r; }
}
const C={}; for(const [role,pw] of [['admin','admin123'],['coordinator','coordinator123'],['caregiver','caregiver123'],['family','family123'],['elderly','elderly123']]){ C[role]=new Client(); const r=await C[role].login(`${role}@demo.local`,pw); check(`${role} login`,r.status===200,r.data); }
const register=async(role,name)=>{ const email=`${role}-${uniq}-${ipSeq}@stageh1.test`; const r=await new Client().call('/api/auth/register','POST',{name,email,password:'StagePass123!',role}); return {...r,email}; };

const TZ='Asia/Karachi';
function karachiNow(){ const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value])); return {date:`${p.year}-${p.month}-${p.day}`}; }
const addDays=(d,n)=>{ const x=new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate()+n); return x.toISOString().slice(0,10); };
const today=karachiNow().date;
const appSrc=fs.readFileSync(path.join(root,'frontend','src','App.jsx'),'utf8');

// ---------- Setup: profiles ----------
const pid=((await C.elderly.call('/api/profiles')).data.profiles||[])[0]?.id;
const famProfiles=((await C.family.call('/api/profiles')).data.profiles||[]).map(p=>p.id);
check('demo family is linked to the demo elderly profile',famProfiles.includes(pid));
const otherReg=await register('elderly',`Unlinked Elderly ${uniq}`);
const other=new Client(); await other.login(otherReg.email,'StagePass123!');
const otherPid=((await other.call('/api/profiles')).data.profiles||[])[0]?.id;
check('an unrelated elderly profile exists',!!otherPid&&!famProfiles.includes(otherPid));

// ============================ 1. Appointments ============================
const appt=(over={})=>({elderly_id:pid,provider:`Dr. Own ${uniq}`,location:'Bahawalpur Medical Centre',appointment_date:addDays(today,4),appointment_time:'10:30',reason:'Blood pressure review',...over});
// Elderly creates for themselves.
let r=await C.elderly.call('/api/appointments','POST',appt());
check('elderly can add their own appointment (201)',r.status===201&&r.data.appointment?.status==='Booked',r.data);
const eAppt=r.data.appointment;
check('appointment saves doctor, clinic, date, time and reason',eAppt&&eAppt.provider===`Dr. Own ${uniq}`&&eAppt.location==='Bahawalpur Medical Centre'&&eAppt.appointment_date===addDays(today,4)&&eAppt.appointment_time==='10:30'&&eAppt.reason==='Blood pressure review',eAppt);
r=await C.elderly.call('/api/appointments','POST',appt());
check('duplicate appointment (same person, doctor, date, time) is rejected (409)',r.status===409&&r.data.code==='duplicate_appointment',r.data);
r=await C.elderly.call('/api/appointments','POST',appt({provider:`  dr. own ${uniq.toUpperCase()}  `}));
check('duplicate check ignores case and spaces in the doctor name',r.status===409,r.data);
r=await C.elderly.call('/api/appointments','POST',appt({appointment_date:addDays(today,-1)}));
check('appointment in the past is rejected (400)',r.status===400&&r.data.code==='invalid_appointment',r.data);
r=await C.elderly.call('/api/appointments','POST',appt({appointment_date:'2027-13-40'}));
check('invalid date is rejected (400)',r.status===400,r.data);
r=await C.elderly.call('/api/appointments','POST',appt({appointment_time:'25:99'}));
check('invalid time is rejected (400)',r.status===400,r.data);
r=await C.elderly.call('/api/appointments','POST',appt({provider:'   '}));
check('blank doctor name is rejected (400)',r.status===400,r.data);
r=await C.elderly.call('/api/appointments','POST',appt({reason:'x'.repeat(501),appointment_time:'11:45'}));
check('over-long reason is rejected (400)',r.status===400,r.data);
r=await C.elderly.call('/api/appointments','POST',appt({elderly_id:otherPid,provider:'Dr. Intruder'}));
check('elderly cannot add an appointment for another elderly person (403)',r.status===403,r.data);
r=await other.call(`/api/appointments/${eAppt.id}`,'PUT',{reason:'hijack'});
check('another elderly user cannot edit someone else\'s appointment (403)',r.status===403,r.data);
r=await other.call(`/api/appointments/${eAppt.id}/status`,'PATCH',{status:'Cancelled'});
check('another elderly user cannot cancel someone else\'s appointment (403)',r.status===403,r.data);
check('another elderly user cannot delete someone else\'s appointment (403)',(await other.call(`/api/appointments/${eAppt.id}`,'DELETE')).status===403);
check('another elderly user cannot see someone else\'s appointment',!(((await other.call('/api/appointments')).data.appointments)||[]).some(a=>a.id===eAppt.id));
// Elderly edits / reschedules their own.
r=await C.elderly.call(`/api/appointments/${eAppt.id}`,'PUT',{reason:'Blood pressure and sugar review',location:'City Clinic'});
check('elderly can edit their own appointment details',r.status===200&&r.data.appointment?.reason==='Blood pressure and sugar review'&&r.data.appointment?.status==='Booked',r.data);
r=await C.elderly.call(`/api/appointments/${eAppt.id}`,'PUT',{appointment_date:addDays(today,6),appointment_time:'09:00'});
check('elderly can reschedule their own appointment (status becomes Rescheduled)',r.status===200&&r.data.appointment?.appointment_date===addDays(today,6)&&r.data.appointment?.status==='Rescheduled',r.data);
r=await C.elderly.call(`/api/appointments/${eAppt.id}`,'PUT',{appointment_date:addDays(today,-2)});
check('rescheduling into the past is rejected (400)',r.status===400,r.data);
check('an edit without moving the date is allowed even for unchanged fields',(await C.elderly.call(`/api/appointments/${eAppt.id}`,'PUT',{provider:`Dr. Own ${uniq}`})).status===200);
// Family manages linked profile.
r=await C.family.call('/api/appointments','POST',appt({provider:`Dr. Family ${uniq}`,appointment_time:'14:00'}));
check('family can add an appointment for a linked elderly profile (201)',r.status===201,r.data);
const fAppt=r.data.appointment;
r=await C.family.call('/api/appointments','POST',appt({elderly_id:otherPid,provider:'Dr. Unlinked'}));
check('family cannot add an appointment for an unlinked elderly profile (403)',r.status===403,r.data);
const unlinked=(await other.call('/api/appointments','POST',appt({elderly_id:otherPid,provider:`Dr. Other ${uniq}`}))).data.appointment;
check('unrelated elderly user can add their own appointment',!!unlinked?.id);
check('family cannot edit an unlinked profile\'s appointment (403)',(await C.family.call(`/api/appointments/${unlinked.id}`,'PUT',{reason:'x'})).status===403);
check('family cannot cancel an unlinked profile\'s appointment (403)',(await C.family.call(`/api/appointments/${unlinked.id}/status`,'PATCH',{status:'Cancelled'})).status===403);
check('family cannot delete an unlinked profile\'s appointment (403)',(await C.family.call(`/api/appointments/${unlinked.id}`,'DELETE')).status===403);
check('family cannot see an unlinked profile\'s appointment',!(((await C.family.call('/api/appointments')).data.appointments)||[]).some(a=>a.id===unlinked.id));
r=await C.family.call(`/api/appointments/${fAppt.id}`,'PUT',{appointment_time:'15:30'});
check('family can reschedule a linked profile\'s appointment',r.status===200&&r.data.appointment?.appointment_time==='15:30'&&r.data.appointment?.status==='Rescheduled',r.data);
r=await C.family.call(`/api/appointments/${fAppt.id}/status`,'PATCH',{status:'Cancelled'});
check('family can cancel a linked profile\'s appointment',r.status===200&&r.data.appointment?.status==='Cancelled',r.data);
// Cancelled appointments do not block re-adding the same slot.
r=await C.family.call('/api/appointments','POST',appt({provider:`Dr. Family ${uniq}`,appointment_time:'15:30'}));
check('a cancelled appointment does not count as a duplicate',r.status===201,r.data);
const fAppt2=r.data.appointment;
// Moving into an existing slot is a duplicate.
r=await C.family.call(`/api/appointments/${fAppt2.id}`,'PUT',{provider:`Dr. Own ${uniq}`,appointment_date:addDays(today,6),appointment_time:'09:00'});
check('editing an appointment into an existing one is rejected (409)',r.status===409,r.data);
// Caregivers keep view-only access.
r=await C.caregiver.call('/api/appointments','POST',appt({provider:'Dr. Caregiver',appointment_time:'16:00'}));
check('caregiver cannot add appointments (403)',r.status===403,r.data);
check('caregiver cannot edit appointments (403)',(await C.caregiver.call(`/api/appointments/${eAppt.id}`,'PUT',{reason:'x'})).status===403);
// Staff keep full access.
r=await C.coordinator.call(`/api/appointments/${unlinked.id}`,'PUT',{reason:'Checked by coordinator'});
check('coordinator can still manage any appointment',r.status===200,r.data);
r=await C.admin.call(`/api/appointments/${unlinked.id}/status`,'PATCH',{status:'Completed'});
check('admin can still manage any appointment',r.status===200&&r.data.appointment?.status==='Completed',r.data);
r=await C.coordinator.call('/api/appointments','POST',appt({elderly_id:otherPid,provider:`Dr. Coord ${uniq}`,appointment_time:'12:00'}));
check('coordinator can still add appointments for anyone',r.status===201,r.data);
const staffList=(await C.admin.call('/api/appointments')).data.appointments||[];
check('elderly/family-created appointments appear in admin/coordinator management',staffList.some(a=>a.id===eAppt.id)&&staffList.some(a=>a.id===fAppt2.id)&&((await C.coordinator.call('/api/appointments')).data.appointments||[]).some(a=>a.id===eAppt.id));
// Reminders update (dashboards read the same list).
const elderlyView=(await C.elderly.call('/api/appointments')).data.appointments||[];
check('family-created appointment shows in the elderly person\'s reminders',elderlyView.some(a=>a.id===fAppt2.id&&a.status==='Booked'));
check('rescheduled appointment shows its new time in reminders',elderlyView.some(a=>a.id===eAppt.id&&a.appointment_date===addDays(today,6)&&a.appointment_time==='09:00'));
check('family reminders include the elderly-created appointment',(((await C.family.call('/api/appointments')).data.appointments)||[]).some(a=>a.id===eAppt.id));
check('caregiver still sees reminders for assigned elderly',(((await C.caregiver.call('/api/appointments')).data.appointments)||[]).every(a=>a.elderly_id!==otherPid));
check('no duplicate appointment rows were created',new Set(staffList.map(a=>a.id)).size===staffList.length&&staffList.filter(a=>a.elderly_id===pid&&a.provider===`Dr. Own ${uniq}`&&!['Cancelled','Completed'].includes(a.status)).length===1);
// Notifications to the other party (not the actor), once.
const eNotes=((await C.elderly.call('/api/notifications')).data.notifications||[]).filter(n=>n.related_id===fAppt2.id||n.entity_id===fAppt2.id||/Dr\. Family/.test(n.message||''));
check('elderly is notified when family adds an appointment for them',eNotes.some(n=>/booked/i.test(n.title||'')));
const fNotes=((await C.family.call('/api/notifications')).data.notifications||[]).filter(n=>new RegExp(`Dr\\. Family ${uniq}`).test(n.message||'')&&/booked/i.test(n.title||''));
check('the family member who made the change is not notified about their own action',fNotes.length===0,fNotes);
// Audit.
const logs=(await C.admin.call('/api/audit-logs?q=appointments&page_size=100')).data.audit_logs||[];
check('appointment changes are audited with the actor role',logs.some(l=>l.entity_id===eAppt.id&&/elderly/.test(l.details||''))&&logs.some(l=>l.entity_id===fAppt.id&&/family/.test(l.details||'')));
check('denied appointment changes are audited',logs.some(l=>l.action==='authorization_denied'&&l.entity_id===eAppt.id));
// Frontend wiring.
const apptPage=appSrc.slice(appSrc.indexOf('function Appointments('),appSrc.indexOf('const EMPTY_APPT'));
check('Manage Appointments is offered to elderly, family, coordinator and admin only',/MANAGE_APPOINTMENT_ROLES=\['elderly','family','coordinator','admin'\]/.test(appSrc)&&/canManage&&<AppointmentManagement/.test(apptPage));
check('section is clearly labelled "Manage Appointments"',/>Manage Appointments</.test(appSrc));
check('management uses an edit form (no prompt-based rescheduling)',!/prompt\('New appointment/i.test(appSrc)&&/Save changes/.test(appSrc)&&/Cancel appointment/.test(appSrc));
check('elderly users are not asked to pick another person (selector only with several profiles)',/const showPerson=profiles\.length>1/.test(appSrc));
const remSrc=fs.readFileSync(path.join(root,'frontend','src','components','AppointmentReminders.jsx'),'utf8');
check('dashboard reminder component stays read-only',!/post\(|patch\(|put\(|del\(/.test(remSrc));

// ============================ 2. Registration label ============================
const authPage=fs.readFileSync(path.join(root,'frontend','src','components','AuthPage.jsx'),'utf8');
check('registration shows the role as "Coordinator"',/\{ value: 'coordinator', label: 'Coordinator' \}/.test(authPage)&&!/Care coordinator/.test(authPage));
check('only one coordinator role option exists',(authPage.match(/value: 'coordinator'/g)||[]).length===1);
const coordReg=await register('coordinator',`New Coord ${uniq}`);
check('coordinator registration still uses role "coordinator" (pending approval)',coordReg.status===201&&coordReg.data.user?.role==='coordinator'&&coordReg.data.user?.status==='pending_approval',coordReg.data);
check('existing coordinator still signs in and has coordinator access',C.coordinator.user?.role==='coordinator'&&(await C.coordinator.call('/api/auth/approvals')).status===200);

// ============================ 3. Transport caregiver assignment ============================
const trip=(await C.elderly.call('/api/transport','POST',{elderly_id:pid,destination:`Clinic ${uniq}`,pickup_location:'Home',travel_date:addDays(today,3),travel_time:'10:00'})).data.trip;
check('trip created for assignment tests',!!trip?.id);
check('trips without a caregiver still load (caregiver_name empty)',(((await C.elderly.call('/api/transport')).data.trips)||[]).some(t=>t.id===trip.id&&t.caregiver_name===''));
const cgs=(await C.admin.call('/api/caregivers')).data.caregivers||[];
const demoCg=cgs.find(c=>c.user_id===C.caregiver.user.id);
check('staff caregiver list includes name, availability, specialty and account status',demoCg&&demoCg.name&&demoCg.availability&&'specialization' in demoCg&&demoCg.user?.status==='active',demoCg);
await C.caregiver.call('/api/caregivers/me/availability','PATCH',{availability:'available'});
// Unauthorized roles.
for(const role of ['elderly','family','caregiver']){
  const x=await C[role].call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:demoCg.id});
  check(`${role} cannot assign a caregiver (no change saved)`,x.status===403||(x.status===200&&!x.data.trip?.assigned_caregiver_id),x);
}
check('trip still unassigned after unauthorized attempts',!(((await C.admin.call('/api/transport')).data.trips)||[]).find(t=>t.id===trip.id)?.assigned_caregiver_id);
// Invalid IDs.
r=await C.admin.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:'does-not-exist'});
check('unknown caregiver id is rejected (400)',r.status===400&&r.data.code==='invalid_caregiver',r.data);
r=await C.admin.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:C.family.user.id});
check('a non-caregiver id is rejected (400)',r.status===400,r.data);
// Pending caregiver.
const pendReg=await register('caregiver',`Pending CG ${uniq}`);
const pendCg=((await C.admin.call('/api/caregivers')).data.caregivers||[]).find(c=>c.user_id===pendReg.data.user?.id);
r=await C.admin.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:pendCg?.id});
check('unapproved (pending) caregiver is rejected (400)',!!pendCg&&r.status===400&&/not approved/i.test(r.data.error),r.data);
// Approved but deactivated caregiver.
const inReg=await register('caregiver',`Inactive CG ${uniq}`);
await C.admin.call(`/api/auth/users/${inReg.data.user?.id}/approve`,'POST',{});
const inCg=((await C.admin.call('/api/caregivers')).data.caregivers||[]).find(c=>c.user_id===inReg.data.user?.id);
await C.admin.call(`/api/auth/users/${inReg.data.user?.id}`,'PATCH',{status:'inactive'});
r=await C.admin.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:inCg?.id});
check('inactive caregiver account is rejected (400)',inCg?.status==='approved'&&r.status===400&&/not active/i.test(r.data.error),{cg:inCg?.status,r:r.data});
// Offline caregiver.
await C.caregiver.call('/api/caregivers/me/availability','PATCH',{availability:'offline'});
r=await C.admin.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:demoCg.id});
check('offline (unavailable) caregiver is rejected (400)',r.status===400&&/offline/i.test(r.data.error),r.data);
await C.caregiver.call('/api/caregivers/me/availability','PATCH',{availability:'available'});
// Successful assignment.
r=await C.admin.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:demoCg.id});
check('admin assigns an approved, available caregiver',r.status===200&&r.data.trip?.assigned_caregiver_id===demoCg.id&&r.data.trip?.status==='Assigned',r.data);
check('assigned caregiver name is returned with the trip',r.data.trip?.caregiver_name===demoCg.name,r.data.trip);
check('existing provider field is unchanged by caregiver assignment',(r.data.trip?.assigned_provider||'')==='');
const viewTrip=async c=>(((await c.call('/api/transport')).data.trips)||[]).find(t=>t.id===trip.id);
for(const role of ['elderly','family','coordinator','admin']){ const t=await viewTrip(C[role]); check(`${role} sees the assigned caregiver name on the trip`,t?.caregiver_name===demoCg.name,t); }
check('assigned caregiver sees the trip',!!(await viewTrip(C.caregiver)));
check('unrelated elderly cannot see the trip',!(await viewTrip(other)));
check('caregiver is notified of the assignment',(((await C.caregiver.call('/api/notifications')).data.notifications)||[]).some(n=>n.type==='transport_assigned'&&new RegExp(`Clinic ${uniq}`).test(n.message||'')));
check('elderly is told which caregiver was assigned',(((await C.elderly.call('/api/notifications')).data.notifications)||[]).some(n=>n.type==='transport_status'&&n.message?.includes(demoCg.name)&&n.message?.includes(`Clinic ${uniq}`)));
check('assignment is audited',((await C.admin.call('/api/audit-logs?action=transport_assign&page_size=100')).data.audit_logs||[]).some(l=>l.entity_id===trip.id));
// Coordinator can assign too; provider field still works alongside.
r=await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{assigned_provider:'City Ambulance'});
check('provider/driver field still works and keeps the caregiver',r.status===200&&r.data.trip?.assigned_provider==='City Ambulance'&&r.data.trip?.caregiver_name===demoCg.name,r.data);
r=await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:''});
check('empty caregiver choice is rejected with a clear message',r.status===400&&/choose a caregiver/i.test(r.data.error),r.data);
await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{status:'Completed'});
r=await C.coordinator.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:demoCg.id});
check('completed trips cannot be re-assigned',r.status===400,r.data);
// Old record with a provider but no caregiver.
const oldTrip=(await C.family.call('/api/transport','POST',{elderly_id:pid,destination:`Old ${uniq}`,pickup_location:'Home',travel_date:addDays(today,2),travel_time:'11:00'})).data.trip;
await C.admin.call(`/api/transport/${oldTrip.id}`,'PATCH',{assigned_provider:'Legacy Driver'});
const ot=(((await C.family.call('/api/transport')).data.trips)||[]).find(t=>t.id===oldTrip.id);
check('records with only a provider (no caregiver) still display correctly',ot?.assigned_provider==='Legacy Driver'&&ot?.caregiver_name===''&&ot?.status==='Assigned',ot);
// Frontend wiring.
check('transport page offers a caregiver picker (no free-text prompt) for staff',/function TripCaregiverAssign\(/.test(appSrc)&&/label="Caregiver"/.test(appSrc)&&/staff&&<div className="flex flex-wrap gap-2">/.test(appSrc));
check('picker shows name, availability and specialty',/\$\{c\.name\|\|'Caregiver'\} · \$\{AVAILABILITY_LABEL/.test(appSrc)&&/c\.specialization\|\|'General care'/.test(appSrc));
check('picker hides unapproved, inactive and offline caregivers',/c\.status==='approved'&&\(c\.user\?\.status\|\|'active'\)==='active'&&c\.availability!=='offline'/.test(appSrc));
check('clear message when no caregiver can be assigned',/No caregivers are available to assign right now/.test(appSrc));
check('trip cards show the assigned caregiver',/Caregiver: \{t\.caregiver_name\?/.test(appSrc));
const dash=f=>fs.readFileSync(path.join(root,'frontend','src','components','dashboards',f),'utf8');
check('coordinator dashboard shows the caregiver on trips',/tr\.caregiver_name/.test(dash('CoordinatorDashboard.jsx')));
check('family dashboard shows the caregiver on trips',/t\.caregiver_name/.test(dash('FamilyDashboard.jsx')));

console.log(`\nSTAGE H.1 TESTS: ${pass} passed, ${fail} failed, ${pass+fail} total`);
process.exit(fail?1:0);
