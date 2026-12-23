// Security tests: authentication, sessions, CSRF, and role + ownership authorization.
// Needs a backend in LOCAL SQLITE mode with the demo seed (run via `npm test`, which starts a
// throwaway server). TEST_JWT_SECRET must equal that server's JWT_SECRET (used to forge tokens).
import crypto from 'node:crypto';
const base=process.env.API_BASE||'http://127.0.0.1:4000';
const SECRET=process.env.TEST_JWT_SECRET;
let pass=0,fail=0;
function check(name,cond,extra=''){ if(cond){pass++;console.log('PASS',name);}else{fail++;console.log('FAIL',name,typeof extra==='string'?extra:JSON.stringify(extra));} }

class Client{
  constructor(name){ this.name=name; this.cookie=''; }
  async call(path,method='GET',body,{csrf=true,raw}={}){
    const headers={'Content-Type':'application/json',...(csrf?{'X-Requested-With':'CareConnect'}:{}),...(this.cookie?{Cookie:this.cookie}:{})};
    const res=await fetch(base+path,{method,headers,body:raw??(body?JSON.stringify(body):undefined)});
    const set=res.headers.get('set-cookie'); if(set){ const v=set.split(';')[0]; this.cookie=v.endsWith('=')?'':v; this.setCookie=set; }
    const text=await res.text(); let data; try{data=JSON.parse(text)}catch{data=text}
    return {status:res.status,data,headers:res.headers};
  }
  async login(email,password){ const r=await this.call('/api/auth/login','POST',{email,password}); if(r.status!==200) throw new Error(`login ${email} failed: ${r.status} ${JSON.stringify(r.data)}`); this.user=r.data.user; return r; }
}
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const forge=(payload,secret=SECRET,alg='HS256')=>{ const h=b64({alg,typ:'JWT'}), p=b64(payload); const sig=alg==='none'?'':crypto.createHmac('sha256',secret).update(`${h}.${p}`).digest('base64url'); return `${h}.${p}.${sig}`; };
const withToken=t=>{ const c=new Client('forged'); c.cookie=`se_session=${t}`; return c; };
const now=()=>Math.floor(Date.now()/1000);
const uniq=Date.now().toString(36);

// ---------- Setup ----------
const admin=new Client('admin'), coord=new Client('coordinator'), ali=new Client('caregiver Ali'), sara=new Client('caregiver Sara'), elderA=new Client('elderly A'), fatima=new Client('family Fatima (linked to A)');
await admin.login('admin@demo.local','admin123'); await coord.login('coordinator@demo.local','coordinator123');
await ali.login('caregiver@demo.local','caregiver123'); await sara.login('caregiver2@demo.local','caregiver123');
await elderA.login('elderly@demo.local','elderly123'); await fatima.login('family@demo.local','family123');
const anon=new Client('anonymous');
const victimEmail=`victim-${uniq}@test.local`, outsiderEmail=`outsider-${uniq}@test.local`;
check('register elderly B',(await anon.call('/api/auth/register','POST',{name:'Victim B',email:victimEmail,password:'victimpass1',role:'elderly'})).status===201);
check('register unlinked family',(await anon.call('/api/auth/register','POST',{name:'Outsider',email:outsiderEmail,password:'outsider123',role:'family'})).status===201);
const victim=new Client('elderly B'), outsider=new Client('family (unlinked)');
await victim.login(victimEmail,'victimpass1'); await outsider.login(outsiderEmail,'outsider123');
const pidA=(await elderA.call('/api/profiles')).data.profiles[0].id, pidB=(await victim.call('/api/profiles')).data.profiles[0].id;
check('setup: two distinct elderly profiles',pidA&&pidB&&pidA!==pidB);

// ---------- Infrastructure ----------
const health=await anon.call('/api/health');
check('health reports database connected',health.status===200&&health.data.database_connected===true,health.data);
check('security headers set',health.headers.get('x-content-type-options')==='nosniff'&&health.headers.get('x-frame-options')==='DENY'&&!health.headers.get('x-powered-by'));
const badJson=await admin.call('/api/requests','POST',null,{raw:'{bad json'});
check('malformed JSON -> 400 without internals',badJson.status===400&&!/at |stack|Error:/.test(JSON.stringify(badJson.data)),badJson.data);

// ---------- Authentication & sessions ----------
const lr=await new Client('x').call('/api/auth/login','POST',{email:'family@demo.local',password:'family123'});
check('login returns no token in the body',lr.status===200&&!lr.data.token&&!!lr.data.user);
const sc=lr.headers.get('set-cookie')||'';
check('session cookie is HttpOnly, SameSite=Strict, Path=/api, has Max-Age',/HttpOnly/i.test(sc)&&/SameSite=Strict/i.test(sc)&&/Path=\/api/i.test(sc)&&/Max-Age=\d+/i.test(sc),sc);
check('no cookie -> 401',(await anon.call('/api/auth/me')).status===401);
check('wrong password -> 401',(await anon.call('/api/auth/login','POST',{email:'family@demo.local',password:'wrong-pass'})).status===401);
check('unknown email -> same 401 message',(await anon.call('/api/auth/login','POST',{email:'nobody@test.local',password:'wrong-pass'})).data.error==='Invalid email or password');
const me=(await fatima.call('/api/auth/me')).data.user;
check('/me restores session from cookie',me?.email==='family@demo.local'&&me.role==='family');
check('tampered token -> 401',(await withToken(fatima.cookie.split('=')[1].slice(0,-2)+'xx').call('/api/auth/me')).status===401);
if(SECRET){
  check('expired token -> 401',(await withToken(forge({sub:me.id,tv:'0',iat:now()-7200,exp:now()-3600})).call('/api/auth/me')).status===401);
  check('token with stale token_version -> 401',(await withToken(forge({sub:me.id,tv:'999',iat:now(),exp:now()+3600})).call('/api/auth/me')).status===401);
  check('token signed with another secret -> 401',(await withToken(forge({sub:me.id,tv:'0',iat:now(),exp:now()+3600},'not-the-secret')).call('/api/auth/me')).status===401);
  check('alg=none token -> 401',(await withToken(forge({sub:me.id,tv:'0',iat:now(),exp:now()+3600},'', 'none')).call('/api/auth/me')).status===401);
  check('forged role claim is ignored (role read from DB)',(await withToken(forge({sub:me.id,tv:'0',role:'admin',iat:now(),exp:now()+3600})).call('/api/auth/users')).status!==200);
} else console.log('SKIP forged-token tests (TEST_JWT_SECRET not set)');
const noCsrf=await fatima.call('/api/requests','POST',{elderly_id:pidA,category:'Meals',description:'csrf'},{csrf:false});
check('state change without CSRF header -> 403',noCsrf.status===403&&noCsrf.data.code==='csrf');

check('register: short password rejected',(await anon.call('/api/auth/register','POST',{name:'X',email:`s-${uniq}@test.local`,password:'short',role:'family'})).status===400);
check('register: invalid email rejected',(await anon.call('/api/auth/register','POST',{name:'X',email:'not-an-email',password:'longenough1',role:'family'})).status===400);
const coordReg=await anon.call('/api/auth/register','POST',{name:'X',email:`c-${uniq}@test.local`,password:'longenough1',role:'coordinator',status:'active'});
check('register: coordinator accepted but pending approval (no access)',coordReg.status===201&&coordReg.data.user?.status==='pending_approval'&&(await anon.call('/api/auth/login','POST',{email:`c-${uniq}@test.local`,password:'longenough1'})).status===403);
check('register: admin refused once an admin exists',(await anon.call('/api/auth/register','POST',{name:'X',email:`a-${uniq}@test.local`,password:'longenough1',role:'admin'})).status===403);
const cgEmail=`cg-${uniq}@test.local`;
await anon.call('/api/auth/register','POST',{name:'New CG',email:cgEmail,password:'longenough1',role:'caregiver',status:'active'});
check('register: client-sent status ignored (caregiver stays pending)',(await anon.call('/api/auth/login','POST',{email:cgEmail,password:'longenough1'})).status===403);

// Logout revokes the session everywhere (a copied cookie stops working).
const l1=new Client('outsider-1'); await l1.login(outsiderEmail,'outsider123'); const copy=new Client('copy'); copy.cookie=l1.cookie;
await l1.call('/api/auth/logout','POST');
check('logout clears cookie',l1.cookie===''&&/Max-Age=0/.test(l1.setCookie));
check('copied cookie rejected after logout',(await copy.call('/api/auth/me')).status===401);
check('logout also ended the other session of that user',(await outsider.call('/api/auth/me')).status===401);
await outsider.login(outsiderEmail,'outsider123');

// Deactivation and role change take effect immediately.
const outsiderId=outsider.user.id;
await admin.call(`/api/auth/users/${outsiderId}`,'PATCH',{status:'inactive'});
check('deactivated user: existing session rejected',(await outsider.call('/api/auth/me')).status===401);
check('deactivated user: cannot log in',(await new Client('x').call('/api/auth/login','POST',{email:outsiderEmail,password:'outsider123'})).status===403);
await admin.call(`/api/auth/users/${outsiderId}`,'PATCH',{status:'active'}); await outsider.login(outsiderEmail,'outsider123');
check('non-admin cannot change roles (incl. own)',(await outsider.call(`/api/auth/users/${outsiderId}`,'PATCH',{role:'admin'})).status===403);
check('coordinator cannot change roles',(await coord.call(`/api/auth/users/${outsiderId}`,'PATCH',{role:'admin'})).status===403);
check('admin cannot demote themselves',(await admin.call(`/api/auth/users/${admin.user.id}`,'PATCH',{role:'family'})).status===400);
check('PUT /me cannot change role',(await outsider.call('/api/auth/me','PUT',{name:'Outsider',role:'admin'})).data.user?.role==='family');

// Password reset ends existing sessions.
const code=(await admin.call(`/api/auth/users/${outsiderId}/reset-code`,'POST')).data.reset_code;
check('reset with admin-issued code',(await anon.call('/api/auth/reset-password','POST',{email:outsiderEmail,reset_code:code,password:'outsider456'})).status===200);
check('password reset revoked existing session',(await outsider.call('/api/auth/me')).status===401);
await outsider.login(outsiderEmail,'outsider456');

// Login throttling.
let last; for(let i=0;i<11;i++) last=await anon.call('/api/auth/login','POST',{email:`throttle-${uniq}@test.local`,password:'wrong-pass'});
check('11th failed login in 15 min -> 429',last.status===429,last.status);

// ---------- Family: only explicitly linked profiles ----------
check('family sees only linked profile',JSON.stringify((await fatima.call('/api/profiles')).data.profiles.map(p=>p.id))===JSON.stringify([pidA]));
check('family cannot open unlinked profile',(await fatima.call(`/api/profiles/${pidB}`)).status===403);
check('unlinked family sees no profiles',(await outsider.call('/api/profiles')).data.profiles.length===0);
check('unlinked family sees no medications',(await outsider.call('/api/medications')).data.medications.length===0);
check('unlinked family cannot create request',(await outsider.call('/api/requests','POST',{elderly_id:pidA,category:'Meals',description:'x'})).status===403);
check('unlinked family cannot send SOS',(await outsider.call('/api/emergency','POST',{elderly_id:pidA})).status===403);
const fatimaLink=(await fatima.call('/api/contacts')).data.contacts.find(c=>c.user_id===fatima.user.id);
await fatima.call(`/api/contacts/${fatimaLink.id}`,'PUT',{elderly_id:pidB,name:'Fatima Ahmad'});
check('family cannot re-point own link to another profile',(await fatima.call(`/api/profiles/${pidB}`)).status===403&&(await admin.call('/api/contacts')).data.contacts.find(c=>c.id===fatimaLink.id).elderly_id===pidA);
check('family cannot link another account',(await fatima.call('/api/contacts','POST',{elderly_id:pidA,name:'X',relationship:'Friend',phone:'1',user_id:outsiderId})).status===403);
const link=await victim.call('/api/contacts','POST',{elderly_id:pidB,name:'Outsider',relationship:'Nephew',phone:'1',user_id:outsiderId});
check('elderly can link a family account to own profile',link.status===201);
check('linked family can now see that profile',(await outsider.call(`/api/profiles/${pidB}`)).status===200);
await victim.call(`/api/contacts/${link.data.contact.id}`,'DELETE');
check('unlinking removes access',(await outsider.call(`/api/profiles/${pidB}`)).status===403);
await elderA.call(`/api/profiles/${pidA}`,'PUT',{user_id:victim.user.id,address:'Changed address'});
const pA=(await admin.call(`/api/profiles/${pidA}`)).data.profile;
check('profile owner (user_id) cannot be changed via update',pA.user_id===elderA.user.id&&pA.address==='Changed address');
check('elderly cannot create a profile for someone else',(await elderA.call('/api/profiles','POST',{user_id:victim.user.id})).status!==201);

// ---------- Requests ----------
const reqB=(await victim.call('/api/requests','POST',{elderly_id:pidB,category:'Meals',description:'Victim request'})).data.request;
check('unrelated user cannot change request status',(await outsider.call(`/api/requests/${reqB.id}/status`,'PATCH',{status:'Cancelled'})).status===403);
check('caregiver cannot change request status directly',(await ali.call(`/api/requests/${reqB.id}/status`,'PATCH',{status:'Cancelled'})).status===403);
check('owner cannot mark own request Completed',(await victim.call(`/api/requests/${reqB.id}/status`,'PATCH',{status:'Assigned'})).status===403);
check('unlinked family cannot read request',(await outsider.call(`/api/requests/${reqB.id}`)).status===403);
const reqA=(await fatima.call('/api/requests','POST',{elderly_id:pidA,category:'Shopping',description:'Linked family request'})).data.request;
check('linked family can cancel own request',(await fatima.call(`/api/requests/${reqA.id}/status`,'PATCH',{status:'Cancelled'})).data.request?.status==='Cancelled');
check('elderly/family cannot list tasks',(await elderA.call('/api/tasks')).status===403&&(await fatima.call('/api/tasks')).status===403);

// ---------- Caregivers: only assigned work ----------
const aliTask=(await ali.call('/api/tasks')).data.tasks[0];
check('caregiver sees own tasks only',aliTask&&(await ali.call('/api/tasks')).data.tasks.every(t=>t.caregiver_id===aliTask.caregiver_id));
check('other caregiver cannot open that task',(await sara.call(`/api/tasks/${aliTask.id}`)).status===403);
check('other caregiver cannot update that task',(await sara.call(`/api/tasks/${aliTask.id}/status`,'PATCH',{action:'complete'})).status===403);
check('other caregiver cannot open its request',(await sara.call(`/api/requests/${aliTask.request_id}`)).status===403);
const medB=(await victim.call('/api/medications','POST',{elderly_id:pidB,name:'Vitamin D',dosage:'1 tab',schedule_time:'09:00'})).data.medication;
const aliMeds=(await ali.call('/api/medications')).data.medications;
check('assigned caregiver sees meds of assigned elderly',aliMeds.some(m=>m.elderly_id===pidA));
check('caregiver does not see meds of unassigned elderly',!aliMeds.some(m=>m.elderly_id===pidB));
check('unassigned caregiver sees no meds of A',!(await sara.call('/api/medications')).data.medications.some(m=>m.elderly_id===pidA));
check('caregiver cannot see unassigned contacts/appointments',!(await sara.call('/api/contacts')).data.contacts.some(c=>c.elderly_id===pidA)&&!(await sara.call('/api/appointments')).data.appointments.some(a=>a.elderly_id===pidA));
const medA=aliMeds.find(m=>m.elderly_id===pidA);
check('assigned caregiver can record medication taken',(await ali.call(`/api/medications/${medA.id}/record`,'POST',{status:'taken'})).status===201);
check('unassigned caregiver cannot record medication',(await sara.call(`/api/medications/${medA.id}/record`,'POST',{status:'taken'})).status===403);
check('caregiver cannot add/delete medications',(await ali.call('/api/medications','POST',{elderly_id:pidA,name:'X',dosage:'1',schedule_time:'08:00'})).status===403&&(await ali.call(`/api/medications/${medA.id}`,'DELETE')).status===403);
check('caregiver cannot edit elderly profile',(await ali.call(`/api/profiles/${pidA}`,'PUT',{address:'x'})).status===403);
const trip=(await victim.call('/api/transport','POST',{elderly_id:pidB,destination:'Clinic',travel_date:new Date(Date.now()+30*86400000).toISOString().slice(0,10),travel_time:'10:00'})).data.trip;
check('unassigned caregiver cannot update trip',(await sara.call(`/api/transport/${trip.id}`,'PATCH',{status:'Completed'})).status===403);
const aliCg=(await coord.call('/api/caregivers')).data.caregivers.find(c=>c.email==='caregiver@demo.local'), saraCg=(await coord.call('/api/caregivers')).data.caregivers.find(c=>c.email==='caregiver2@demo.local');
await coord.call(`/api/transport/${trip.id}`,'PATCH',{assigned_caregiver_id:aliCg.id});
const tripUpd=await ali.call(`/api/transport/${trip.id}`,'PATCH',{status:'In Progress',assigned_caregiver_id:saraCg.id});
check('assigned caregiver can update trip status',tripUpd.status===200&&tripUpd.data.trip.status==='In Progress');
check('caregiver cannot reassign trip',tripUpd.data.trip.assigned_caregiver_id===aliCg.id);

// ---------- Emergencies ----------
const sos=(await victim.call('/api/emergency','POST',{elderly_id:pidB,description:'Victim SOS'})).data.alert;
check('unlinked family cannot resolve alert',(await fatima.call(`/api/emergency/${sos.id}/resolve`,'PATCH',{outcome:'x'})).status===403);
check('unassigned caregiver cannot resolve alert',(await sara.call(`/api/emergency/${sos.id}/resolve`,'PATCH',{outcome:'x'})).status===403);
check('unassigned caregiver not notified of SOS',!(await sara.call('/api/notifications')).data.notifications.some(n=>n.ref_id===sos.id));
check('coordinator notified of SOS',(await coord.call('/api/notifications')).data.notifications.some(n=>n.ref_id===sos.id));
check('coordinator can resolve alert',(await coord.call(`/api/emergency/${sos.id}/resolve`,'PATCH',{outcome:'Safe'})).status===200);
check('caregiver cannot see unassigned alerts',!(await sara.call('/api/emergency')).data.alerts.some(a=>a.elderly_id===pidB));

// ---------- Staff-only and reports ----------
check('elderly cannot run scheduler',(await elderA.call('/api/scheduler/run','POST')).status===403);
check('coordinator can run scheduler',(await coord.call('/api/scheduler/run','POST')).status===200);
check('elderly cannot read audit logs',(await elderA.call('/api/audit-logs')).status===403);
check('coordinator cannot change settings',(await coord.call('/api/settings','PUT',{system_name:'x'})).status===403);
check('family cannot list users',(await fatima.call('/api/auth/users')).status===403);
check('family cannot rate another person\'s request',(await outsider.call('/api/feedback','POST',{request_id:reqB.id,rating:5})).status===403);
const sumV=(await victim.call('/api/reports/summary')).data.summary, sumAdmin=(await admin.call('/api/reports/summary')).data.summary;
check('summary is scoped for non-staff',sumV.users===0&&sumV.requests<sumAdmin.requests,{victim:sumV.requests,admin:sumAdmin.requests});
const cgList=(await fatima.call('/api/caregivers')).data.caregivers;
check('caregiver contact details hidden from non-staff',cgList.length>0&&cgList.every(c=>c.email===undefined&&c.phone===undefined));

console.log(`\nSECURITY TESTS: ${pass} passed, ${fail} failed, ${pass+fail} total`);
process.exit(fail?1:0);
