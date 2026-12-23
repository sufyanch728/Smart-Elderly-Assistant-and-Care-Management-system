// Stage H tests: coordinator self-registration, caregiver/coordinator approval permissions,
// future-only transport scheduling (Asia/Karachi, enforced by the API), and appointment reminders.
// Runs on the throwaway legacy server with the mocked email provider (see run-tests.mjs), after
// the password-reset suite, so approval emails can be checked without real network calls.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const base=process.env.API_BASE||'http://127.0.0.1:4000';
const emailLog=process.env.TEST_EMAIL_LOG||'';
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
    return {status:res.status,data,text};
  }
  async login(email,password){ const r=await this.call('/api/auth/login','POST',{email,password}); this.user=r.data.user; return r; }
}
const C={}; for(const [role,pw] of [['admin','admin123'],['coordinator','coordinator123'],['caregiver','caregiver123'],['family','family123'],['elderly','elderly123']]){ C[role]=new Client(); const r=await C[role].login(`${role}@demo.local`,pw); check(`${role} login`,r.status===200,r.data); }
const anon=()=>new Client();
const register=(role,extra={})=>{ const email=`${role}-${uniq}-${ipSeq}@stageh.test`; return anon().call('/api/auth/register','POST',{name:`${role} ${uniq}`,email,password:'StagePass123!',role,...extra}).then(r=>({...r,email})); };

// ============================ 1. Coordinator registration ============================
const authPage=fs.readFileSync(path.join(root,'frontend','src','components','AuthPage.jsx'),'utf8');
check('registration form offers the Coordinator role',/value:\s*'coordinator'/.test(authPage));
check('registration form never offers admin except first-account bootstrap',/\.\.\.\(needsAdmin \? \[\{ value: 'admin'/.test(authPage));
const coordX=await register('coordinator',{status:'active'});
check('coordinator registration accepted (201)',coordX.status===201,coordX.data);
check('coordinator account is pending_approval (client-sent status ignored)',coordX.data.user?.status==='pending_approval'&&coordX.data.user?.role==='coordinator',coordX.data.user);
check('coordinator confirmation message',coordX.data.message==='Your coordinator registration has been submitted. Please wait for administrator approval.',coordX.data.message);
const xPending=new Client(); const xLogin=await xPending.call('/api/auth/login','POST',{email:coordX.email,password:'StagePass123!'});
check('unapproved coordinator cannot sign in (403 pending_approval)',xLogin.status===403&&xLogin.data.code==='pending_approval'&&/administrator approval/.test(xLogin.data.error),xLogin.data);
check('unapproved coordinator gets no session (no dashboard access)',(await xPending.call('/api/auth/me')).status===401&&(await xPending.call('/api/requests')).status===401);
const adminReg=await register('admin');
check('public registration cannot create an admin (403)',adminReg.status===403,adminReg.data);
const adminNotif=(await C.admin.call('/api/notifications')).data.notifications||[];
check('admins are notified of the coordinator registration',adminNotif.some(n=>n.type==='coordinator_approval'&&n.ref_id===coordX.data.user?.id));
const coordNotif=(await C.coordinator.call('/api/notifications')).data.notifications||[];
check('coordinators are not notified of coordinator registrations',!coordNotif.some(n=>n.ref_id===coordX.data.user?.id));

// ============================ 3. Approval permissions ============================
const cgA=await register('caregiver',{specialization:'Mobility support'}), cgB=await register('caregiver'), cgC=await register('caregiver'), coordY=await register('coordinator');
check('caregiver registrations are pending',[cgA,cgB,cgC].every(r=>r.status===201&&r.data.user?.status==='pending_approval'));
check('coordinators are notified of caregiver registrations',((await C.coordinator.call('/api/notifications')).data.notifications||[]).some(n=>n.type==='caregiver_approval'&&n.ref_id===cgA.data.user?.id));

const qCoord=await C.coordinator.call('/api/auth/approvals');
check('coordinator sees pending caregiver registrations',qCoord.status===200&&qCoord.data.pending.some(u=>u.id===cgA.data.user.id));
check('coordinator does not see pending coordinator registrations',!qCoord.data.pending.some(u=>u.role==='coordinator'),qCoord.data.pending.map(u=>u.role));
check('approval list shows name, email, requested role, status and registration date',qCoord.data.pending.every(u=>u.name&&u.email&&u.requested_role&&u.status==='pending_approval'&&u.created_at));
check('approval list shows caregiver specialization',qCoord.data.pending.find(u=>u.id===cgA.data.user.id)?.specialization==='Mobility support');
const qAdmin=await C.admin.call('/api/auth/approvals');
check('admin sees pending caregiver and coordinator registrations',qAdmin.data.pending.some(u=>u.id===cgA.data.user.id)&&qAdmin.data.pending.some(u=>u.id===coordX.data.user.id));
check('admin pending count matches the list',qAdmin.data.counts.total===qAdmin.data.pending.length&&qAdmin.data.counts.coordinator>=2);
check('approval list never returns password hashes or tokens',!/password_hash|reset_token|token_version|avatar_path/.test(qAdmin.text));
for(const role of ['elderly','family','caregiver']){
  check(`${role} cannot view pending registrations (403)`,(await C[role].call('/api/auth/approvals')).status===403);
  check(`${role} cannot approve a caregiver (403)`,(await C[role].call(`/api/auth/users/${cgB.data.user.id}/approve`,'POST')).status===403);
  check(`${role} cannot reject a caregiver (403)`,(await C[role].call(`/api/auth/users/${cgB.data.user.id}/reject`,'POST')).status===403);
}
check('logged-out approval rejected (401)',(await anon().call(`/api/auth/users/${cgB.data.user.id}/approve`,'POST')).status===401);

const apA=await C.coordinator.call(`/api/auth/users/${cgA.data.user.id}/approve`,'POST');
check('coordinator approves a caregiver',apA.status===200&&apA.data.user?.status==='active',apA.data);
const aClient=new Client(); const aLogin=await aClient.login(cgA.email,'StagePass123!');
check('approved caregiver can sign in',aLogin.status===200&&aLogin.data.user.role==='caregiver');
const cgRow=((await C.admin.call('/api/caregivers')).data.caregivers||[]).find(c=>c.user_id===cgA.data.user.id);
check('approved caregiver profile is approved (assignable)',cgRow?.status==='approved',cgRow);
check('approved caregiver receives an in-app notification',((await aClient.call('/api/notifications')).data.notifications||[]).some(n=>n.type==='account_approval'));
const apB=await C.admin.call(`/api/auth/users/${cgB.data.user.id}/approve`,'POST');
check('admin approves a caregiver',apB.status===200&&apB.data.user?.status==='active');
check('already-processed registration cannot be approved again (409)',(await C.admin.call(`/api/auth/users/${cgB.data.user.id}/approve`,'POST')).status===409);
const rjC=await C.coordinator.call(`/api/auth/users/${cgC.data.user.id}/reject`,'POST',{reason:'Missing documents'});
check('coordinator rejects a caregiver',rjC.status===200&&rjC.data.user?.status==='inactive',rjC.data);
const cLogin=await anon().call('/api/auth/login','POST',{email:cgC.email,password:'StagePass123!'});
check('rejected caregiver cannot sign in',cLogin.status===403,cLogin.data);
check('rejected caregiver is removed from the pending list',!(await C.coordinator.call('/api/auth/approvals')).data.pending.some(u=>u.id===cgC.data.user.id));
check('rejected caregiver profile is not assignable',((await C.admin.call('/api/caregivers')).data.caregivers||[]).find(c=>c.user_id===cgC.data.user.id)?.status==='suspended');

check('coordinator user list hides pending coordinator registrations',!((await C.coordinator.call('/api/auth/users?page_size=100')).data.users||[]).some(u=>u.id===coordX.data.user.id)&&((await C.admin.call('/api/auth/users?page_size=100')).data.users||[]).some(u=>u.id===coordX.data.user.id));
check('coordinator cannot open a pending coordinator\'s details (404)',(await C.coordinator.call(`/api/auth/users/${coordX.data.user.id}`)).status===404);
check('coordinator dashboard recent registrations hide pending coordinators',!((await C.coordinator.call('/api/reports/admin-dashboard')).data.dashboard?.recent_registrations||[]).some(u=>u.id===coordX.data.user.id));
const coordTry=await C.coordinator.call(`/api/auth/users/${coordX.data.user.id}/approve`,'POST');
check('coordinator cannot approve a coordinator (403)',coordTry.status===403,coordTry.data);
check('coordinator cannot reject a coordinator (403)',(await C.coordinator.call(`/api/auth/users/${coordX.data.user.id}/reject`,'POST')).status===403);
check('coordinator registration still pending after blocked attempts',(await C.admin.call(`/api/auth/users/${coordX.data.user.id}`)).data.user?.status==='pending_approval');
const apX=await C.admin.call(`/api/auth/users/${coordX.data.user.id}/approve`,'POST');
check('admin approves a coordinator',apX.status===200&&apX.data.user?.status==='active'&&apX.data.user?.role==='coordinator',apX.data);
const xClient=new Client(); const xl=await xClient.login(coordX.email,'StagePass123!');
check('approved coordinator can sign in with the coordinator role',xl.status===200&&xl.data.user.role==='coordinator');
check('approved coordinator can use coordinator functions',(await xClient.call('/api/auth/users?page_size=5')).status===200&&(await xClient.call('/api/auth/approvals')).status===200);
check('newly approved coordinator cannot approve another coordinator (403)',(await xClient.call(`/api/auth/users/${coordY.data.user.id}/approve`,'POST')).status===403);
check('coordinator cannot approve their own account (403)',(await xClient.call(`/api/auth/users/${coordX.data.user.id}/approve`,'POST')).status===403);
check('admin cannot approve their own account (403)',(await C.admin.call(`/api/auth/users/${C.admin.user.id}/approve`,'POST')).status===403);
check('administrator accounts cannot be approved here (403)',(await C.coordinator.call(`/api/auth/users/${C.admin.user.id}/approve`,'POST')).status===403);
check('elderly/family accounts cannot be approved here (403)',(await C.admin.call(`/api/auth/users/${C.elderly.user.id}/approve`,'POST')).status===403);
check('coordinator cannot change roles via user management (403)',(await xClient.call(`/api/auth/users/${coordY.data.user.id}`,'PATCH',{status:'active'})).status===403);
check('unknown user -> 404',(await C.admin.call('/api/auth/users/00000000-0000-0000-0000-000000000000/approve','POST')).status===404);
const rjY=await C.admin.call(`/api/auth/users/${coordY.data.user.id}/reject`,'POST');
check('admin rejects a coordinator',rjY.status===200&&rjY.data.user?.status==='inactive');

const logs=async a=>(await C.admin.call(`/api/audit-logs?action=${a}&page_size=100`)).data.audit_logs||[];
const approvals=await logs('registration_approve'), rejections=await logs('registration_reject'), denied=await logs('authorization_denied');
check('approvals are audited with actor and role',approvals.some(l=>l.entity_id===cgA.data.user.id&&l.user_id===C.coordinator.user.id)&&approvals.some(l=>l.entity_id===coordX.data.user.id&&l.user_id===C.admin.user.id));
check('rejections are audited (with reason)',rejections.some(l=>l.entity_id===cgC.data.user.id&&/Missing documents/.test(l.details))&&rejections.some(l=>l.entity_id===coordY.data.user.id));
check('blocked approval attempts are audited',denied.some(l=>l.user_id===C.coordinator.user.id&&/registration_approve/.test(l.details)&&l.entity_id===coordX.data.user.id));
if(emailLog&&fs.existsSync(emailLog)){
  const mails=fs.readFileSync(emailLog,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l));
  const to=e=>mails.filter(m=>[].concat(m.to).includes(e));
  check('approved applicant is emailed',to(cgA.email).some(m=>/approved/i.test(m.subject||'')));
  check('rejected applicant is emailed (with reason)',to(cgC.email).some(m=>/not approved/i.test(m.subject||'')&&/Missing documents/.test(JSON.stringify(m))));
}
// Last-active-admin protection still works.
check('last active admin protection preserved',(await C.admin.call(`/api/auth/users/${C.admin.user.id}`,'PATCH',{status:'inactive'})).status===400);

// ============================ 2. Transport scheduling ============================
const TZ='Asia/Karachi';
function karachiNow(at=new Date()){ const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at).map(x=>[x.type,x.value])); return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`}; }
const addDays=(d,n)=>{ const x=new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate()+n); return x.toISOString().slice(0,10); };
const now=karachiNow(), today=now.date, tomorrow=addDays(today,1), yesterday=addDays(today,-1);
const pid=((await C.elderly.call('/api/profiles')).data.profiles||[])[0]?.id;
const tripsBefore=((await C.admin.call('/api/transport')).data.trips||[]).map(t=>`${t.id}|${t.travel_date}|${t.travel_time}`).sort();
const book=(c,date,time)=>c.call('/api/transport','POST',{elderly_id:pid,destination:'Stage H Clinic',pickup_location:'Home',travel_date:date,travel_time:time});
check('tomorrow is accepted',(await book(C.elderly,tomorrow,'10:00')).status===201);
let r=await book(C.elderly,yesterday,'10:00'); check('yesterday is rejected (400)',r.status===400&&r.data.code==='invalid_schedule',r.data);
const later=karachiNow(new Date(Date.now()+30*60000)), earlier=karachiNow(new Date(Date.now()-30*60000));
if(later.date===today){ r=await book(C.elderly,today,later.time); check(`today at a future time (${later.time} PKT) is accepted`,r.status===201,r.data); }
else check('today future time: skipped (less than 30 minutes before midnight in Karachi)',true);
if(earlier.date===today){ r=await book(C.family,today,earlier.time); check(`today at a past time (${earlier.time} PKT) is rejected`,r.status===400,r.data); }
else check('today past time: skipped (less than 30 minutes after midnight in Karachi)',true);
r=await book(C.elderly,today,now.time); check('the current minute counts as past (400)',r.status===400);
// Time zone: a wall-clock time that is still in the future in UTC but already passed in Karachi.
const utcIn1h=new Date(Date.now()+60*60000).toISOString(); const utcDate=utcIn1h.slice(0,10), utcTime=utcIn1h.slice(11,16);
r=await book(C.elderly,utcDate,utcTime); check(`Asia/Karachi is used, not UTC (${utcDate} ${utcTime} is past in Karachi)`,r.status===400,r.data);
for(const [label,d,t] of [['impossible date 2027-02-30','2027-02-30','10:00'],['month 13',`${tomorrow.slice(0,4)}-13-01`,'10:00'],['words instead of a date','tomorrow','10:00'],['date without zero padding',`${tomorrow.slice(0,4)}-1-5`,'10:00'],['hour 25',tomorrow,'25:00'],['one-digit hour',tomorrow,'9:00'],['time with text',tomorrow,'10:00pm'],['missing time',tomorrow,''],['date as a number',20271010,'10:00']]){
  r=await C.elderly.call('/api/transport','POST',{elderly_id:pid,destination:'X',travel_date:d,travel_time:t}); check(`invalid input rejected: ${label}`,r.status===400,r.data);
}
r=await C.family.call('/api/transport','POST',{elderly_id:pid,destination:'Bypass',travel_date:yesterday,travel_time:'23:59'}); check('direct API request with a past date cannot bypass the rule (family)',r.status===400);
r=await C.admin.call('/api/transport','POST',{elderly_id:pid,destination:'Bypass',travel_date:yesterday,travel_time:'12:00'}); check('staff are held to the same rule (admin, past date)',r.status===400);
const tripForReschedule=(await book(C.elderly,addDays(today,3),'11:00')).data.trip;
r=await C.coordinator.call(`/api/transport/${tripForReschedule.id}`,'PATCH',{travel_date:yesterday,travel_time:'11:00'}); check('rescheduling to a past date is rejected',r.status===400,r.data);
if(earlier.date===today){ r=await C.coordinator.call(`/api/transport/${tripForReschedule.id}`,'PATCH',{travel_date:today,travel_time:earlier.time}); check('rescheduling to a past time today is rejected',r.status===400,r.data); }
r=await C.coordinator.call(`/api/transport/${tripForReschedule.id}`,'PATCH',{travel_time:'7:5'}); check('rescheduling with a malformed time is rejected',r.status===400);
r=await C.coordinator.call(`/api/transport/${tripForReschedule.id}`,'PATCH',{travel_date:addDays(today,5),travel_time:'15:30'}); check('rescheduling to a future date and time is accepted',r.status===200&&r.data.trip.travel_date===addDays(today,5)&&r.data.trip.travel_time==='15:30',r.data);
check('elderly cannot reschedule through the staff endpoint (403)',(await C.elderly.call(`/api/transport/${tripForReschedule.id}`,'PATCH',{travel_date:addDays(today,6),travel_time:'10:00'})).status===403);
await C.coordinator.call(`/api/transport/${tripForReschedule.id}`,'PATCH',{status:'Cancelled'});
check('a cancelled trip cannot be rescheduled',(await C.coordinator.call(`/api/transport/${tripForReschedule.id}`,'PATCH',{travel_date:addDays(today,7),travel_time:'10:00'})).status===400);
const tripsAfter=((await C.admin.call('/api/transport')).data.trips||[]).map(t=>`${t.id}|${t.travel_date}|${t.travel_time}`);
check('existing transport records are unchanged',tripsBefore.every(t=>tripsAfter.includes(t)),tripsBefore.filter(t=>!tripsAfter.includes(t)));
const appSrc=fs.readFileSync(path.join(root,'frontend','src','App.jsx'),'utf8');
check('transport form limits the date picker to today (Asia/Karachi)',/label="Date" type="date" min=\{now\.date\}/.test(appSrc));
const timeSrc=fs.readFileSync(path.join(root,'frontend','src','time.js'),'utf8');
check('frontend uses Asia/Karachi for scheduling',/APP_TIME_ZONE = 'Asia\/Karachi'/.test(timeSrc));

// ============================ 4. Appointment reminders ============================
// A second elderly person (not linked to the demo family, not assigned to any caregiver).
const otherEmail=`elderly-${uniq}@stageh.test`;
await anon().call('/api/auth/register','POST',{name:`Other Elderly ${uniq}`,email:otherEmail,password:'StagePass123!',role:'elderly'});
const other=new Client(); await other.login(otherEmail,'StagePass123!');
const otherPid=((await other.call('/api/profiles')).data.profiles||[])[0]?.id;
const apptsBefore=((await C.admin.call('/api/appointments')).data.appointments||[]).map(a=>a.id).sort();
const mk=await C.coordinator.call('/api/appointments','POST',{elderly_id:otherPid,provider:'Dr. Private',location:'City Hospital',appointment_date:addDays(today,2),appointment_time:'09:30',reason:'Private checkup'});
check('staff can still add an appointment (separate management tools)',mk.status===201,mk.data);
const own=await C.coordinator.call('/api/appointments','POST',{elderly_id:pid,provider:'Dr. Reminder',location:'Bahawalpur Medical Centre',appointment_date:addDays(today,1),appointment_time:'10:15',reason:'Follow-up'});
const elderlyList=(await C.elderly.call('/api/appointments')).data.appointments||[];
check('elderly sees only their own appointments',elderlyList.length>0&&elderlyList.every(a=>a.elderly_id===pid));
const famProfiles=((await C.family.call('/api/profiles')).data.profiles||[]).map(p=>p.id);
const famList=(await C.family.call('/api/appointments')).data.appointments||[];
check('family sees only linked profiles\' appointments',famList.length>0&&famList.every(a=>famProfiles.includes(a.elderly_id)));
check('family cannot see an unlinked profile\'s appointments',!famList.some(a=>a.elderly_id===otherPid)&&((await C.family.call(`/api/appointments?elderly_id=${otherPid}`)).data.appointments||[]).length===0);
check('family cannot change an unlinked profile\'s appointment (403)',(await C.family.call(`/api/appointments/${mk.data.appointment.id}/status`,'PATCH',{status:'Cancelled'})).status===403);
const cgProfiles=((await C.caregiver.call('/api/profiles')).data.profiles||[]).map(p=>p.id);
const cgList=(await C.caregiver.call('/api/appointments')).data.appointments||[];
check('caregiver sees only assigned elderly appointments',cgList.every(a=>cgProfiles.includes(a.elderly_id))&&!cgList.some(a=>a.elderly_id===otherPid));
const otherList=(await other.call('/api/appointments')).data.appointments||[];
check('another elderly user sees only their own appointment',otherList.length===1&&otherList[0].id===mk.data.appointment.id);
const staffList=(await C.coordinator.call('/api/appointments')).data.appointments||[];
check('coordinator and admin see all appointments',staffList.some(a=>a.elderly_id===otherPid)&&((await C.admin.call('/api/appointments')).data.appointments||[]).some(a=>a.elderly_id===pid));
const rem=elderlyList.find(a=>a.id===own.data.appointment?.id);
check('reminder data has doctor, date, time, reason, status and clinic',rem&&rem.provider==='Dr. Reminder'&&rem.appointment_date===addDays(today,1)&&rem.appointment_time==='10:15'&&rem.reason==='Follow-up'&&rem.status==='Booked'&&rem.location==='Bahawalpur Medical Centre',rem);
check('reminder data includes the elderly person\'s name',!!rem?.elderly_name);
const apptsAfter=((await C.admin.call('/api/appointments')).data.appointments||[]).map(a=>a.id);
check('existing appointment records remain intact',apptsBefore.every(id=>apptsAfter.includes(id)));
// Frontend: reminder sections expose no booking forms.
const dash=f=>fs.readFileSync(path.join(root,'frontend','src','components','dashboards',f),'utf8');
for(const f of ['ElderlyDashboard.jsx','FamilyDashboard.jsx','CaregiverDashboard.jsx','CoordinatorDashboard.jsx']){
  const s=dash(f); check(`${f}: no appointment booking in the reminder section`,!/Book appointment/i.test(s)&&!/post\(\s*'\/api\/appointments'/.test(s));
}
const apptPage=appSrc.slice(appSrc.indexOf('function Appointments('),appSrc.indexOf('function AppointmentManagement('));
check('Appointments page: reminders are read-only; changes only in the separate Manage Appointments section (Stage H.1: elderly/family/staff, never caregivers)',!/post\(/.test(apptPage)&&/canManage&&<AppointmentManagement/.test(apptPage)&&/MANAGE_APPOINTMENT_ROLES=\['elderly','family','coordinator','admin'\]/.test(appSrc));
const remSrc=fs.readFileSync(path.join(root,'frontend','src','components','AppointmentReminders.jsx'),'utf8');
check('reminder component has no booking actions',!/post\(|patch\(|del\(/.test(remSrc));

console.log(`\nSTAGE H TESTS: ${pass} passed, ${fail} failed, ${pass+fail} total`);
process.exit(fail?1:0);
