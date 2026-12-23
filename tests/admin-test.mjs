// Phase 2 tests: admin dashboard, user management, role/authorization management, audit logs.
// Backend API tested directly for all five roles. Needs a LOCAL SQLITE server with the demo seed
// (run via `npm test`, which starts a throwaway server).
const base=process.env.API_BASE||'http://127.0.0.1:4000';
let pass=0,fail=0;
function check(name,cond,extra=''){ if(cond){pass++;console.log('PASS',name);}else{fail++;console.log('FAIL',name,typeof extra==='string'?extra:JSON.stringify(extra));} }
class Client{
  constructor(){ this.cookie=''; }
  async call(path,method='GET',body){
    const res=await fetch(base+path,{method,headers:{'Content-Type':'application/json','X-Requested-With':'CareConnect',...(this.cookie?{Cookie:this.cookie}:{})},body:body?JSON.stringify(body):undefined});
    const set=res.headers.get('set-cookie'); if(set){ const v=set.split(';')[0]; this.cookie=v.endsWith('=')?'':v; }
    const text=await res.text(); let data; try{data=JSON.parse(text)}catch{data=text}
    return {status:res.status,data};
  }
  async login(email,password){ const r=await this.call('/api/auth/login','POST',{email,password}); this.user=r.data.user; return r; }
}
const uniq=Date.now().toString(36);
const C={ admin:new Client(), coordinator:new Client(), caregiver:new Client(), family:new Client(), elderly:new Client() };
const anon=new Client();

// ---------- All five roles ----------
for(const [role,pw] of [['admin','admin123'],['coordinator','coordinator123'],['caregiver','caregiver123'],['family','family123'],['elderly','elderly123']]){
  const r=await C[role].login(`${role}@demo.local`,pw); check(`${role} login`,r.status===200&&r.data.user.role===role);
}
const admin=C.admin;

// ---------- Admin-only / staff-only endpoints reject other roles ----------
for(const role of ['coordinator','caregiver','family','elderly']){
  check(`${role} cannot create users`,(await C[role].call('/api/auth/users','POST',{name:'X',email:`x-${role}-${uniq}@t.local`,role:'admin'})).status===403);
  check(`${role} cannot change roles`,(await C[role].call(`/api/auth/users/${C[role].user.id}`,'PATCH',{role:'admin'})).status===403);
  check(`${role} cannot issue reset codes`,(await C[role].call(`/api/auth/users/${admin.user.id}/reset-code`,'POST')).status===403);
  check(`${role} cannot change settings`,(await C[role].call('/api/settings','PUT',{system_name:'x'})).status===403);
}
for(const role of ['caregiver','family','elderly']){
  check(`${role} cannot list users`,(await C[role].call('/api/auth/users')).status===403);
  check(`${role} cannot view user details`,(await C[role].call(`/api/auth/users/${admin.user.id}`)).status===403);
  check(`${role} cannot view admin dashboard`,(await C[role].call('/api/reports/admin-dashboard')).status===403);
  check(`${role} cannot read audit log`,(await C[role].call('/api/audit-logs')).status===403);
}
check('coordinator can list users (read-only)',(await C.coordinator.call('/api/auth/users')).status===200);
check('coordinator can view admin dashboard',(await C.coordinator.call('/api/reports/admin-dashboard')).status===200);
const denied=(await admin.call('/api/audit-logs?action=authorization_denied&page_size=100')).data.audit_logs;
check('failed admin authorization is audited (actor + role recorded)',denied.some(a=>a.user_id===C.family.user.id&&/"role":"family"/.test(a.details)),denied.length);

// ---------- User listing: pagination, search, filters ----------
const all=(await admin.call('/api/auth/users?page_size=100')).data;
check('list returns total/page/pages',typeof all.total==='number'&&all.page===1&&all.pages>=1&&all.users.length===all.total);
check('list includes registration date and activity fields',all.users.every(u=>u.created_at&&'last_login_at' in u&&'last_activity_at' in u));
check('admin shows a last login time',!!all.users.find(u=>u.id===admin.user.id).last_login_at);
check('no password hash, reset token or token_version exposed',all.users.every(u=>!('password_hash' in u)&&!('reset_token' in u)&&!('token_version' in u)));
const p1=(await admin.call('/api/auth/users?page_size=2&page=1')).data, p2=(await admin.call('/api/auth/users?page_size=2&page=2')).data;
check('pagination: page size respected and pages differ',p1.users.length===2&&p1.pages===Math.ceil(all.total/2)&&p1.users[0].id!==p2.users[0]?.id);
check('search by name',(await admin.call('/api/auth/users?q=fatima')).data.users.every(u=>/fatima/i.test(u.name))&&(await admin.call('/api/auth/users?q=fatima')).data.total>=1);
check('search by email',(await admin.call('/api/auth/users?q=caregiver2%40demo')).data.users.map(u=>u.email).join()==='caregiver2@demo.local');
const cgs=(await admin.call('/api/auth/users?role=caregiver')).data;
check('filter by role',cgs.total>=2&&cgs.users.every(u=>u.role==='caregiver'));
check('filter by status',(await admin.call('/api/auth/users?status=active')).data.users.every(u=>u.status==='active'));
check('invalid filter rejected',(await admin.call('/api/auth/users?role=superuser')).status===400);
const det=(await admin.call(`/api/auth/users/${C.family.user.id}`)).data;
check('user details include family links with elderly name',det.user?.email==='family@demo.local'&&det.family_links.length>=1&&!!det.family_links[0].elderly_name);
check('caregiver details include caregiver profile',!!(await admin.call(`/api/auth/users/${C.caregiver.user.id}`)).data.caregiver);

// ---------- Create users (incl. privileged roles) ----------
const coordEmail=`new-coord-${uniq}@t.local`;
const created=await admin.call('/api/auth/users','POST',{name:'New Coordinator',email:coordEmail,role:'coordinator',phone:'0300'});
check('admin creates a coordinator (201 + one-time setup code)',created.status===201&&/^\d{6}$/.test(created.data.setup_code||''));
check('duplicate email rejected',(await admin.call('/api/auth/users','POST',{name:'Dup',email:coordEmail,role:'family'})).status===409);
check('new user cannot log in before setting a password',(await new Client().call('/api/auth/login','POST',{email:coordEmail,password:'anything123'})).status===401);
check('new user sets password with setup code',(await anon.call('/api/auth/reset-password','POST',{email:coordEmail,reset_code:created.data.setup_code,password:'coordpass123'})).status===200);
const nc=new Client(); check('new coordinator logs in with own password',(await nc.login(coordEmail,'coordpass123')).status===200&&nc.user.role==='coordinator');
const ncId=nc.user.id;

// ---------- Edit permitted fields ----------
const ed=await admin.call(`/api/auth/users/${ncId}`,'PATCH',{name:'Edited Coordinator',phone:'0311-1234567',password_hash:'x',token_version:'99'});
check('admin edits name and phone',ed.data.user?.name==='Edited Coordinator'&&ed.data.user.phone==='0311-1234567');
check('non-permitted fields ignored (session still valid)',(await nc.call('/api/auth/me')).status===200);
check('invalid email rejected on edit',(await admin.call(`/api/auth/users/${ncId}`,'PATCH',{email:'bad'})).status===400);
check('email already in use rejected on edit',(await admin.call(`/api/auth/users/${ncId}`,'PATCH',{email:'family@demo.local'})).status===409);

// ---------- Role assignment ----------
check('coordinator cannot promote anyone',(await nc.call(`/api/auth/users/${C.family.user.id}`,'PATCH',{role:'coordinator'})).status===403);
check('user cannot elevate own role via /me',(await C.family.call('/api/auth/me','PUT',{role:'admin'})).data.user?.role==='family');
check('role in request body is never trusted at login',(await new Client().call('/api/auth/login','POST',{email:'family@demo.local',password:'family123',role:'admin'})).data.user?.role==='family');
const rc=await admin.call(`/api/auth/users/${ncId}`,'PATCH',{role:'caregiver'});
check('admin changes role',rc.data.user?.role==='caregiver');
check('role change ends the user\'s session',(await nc.call('/api/auth/me')).status===401);
check('role change creates required caregiver record',!!(await admin.call(`/api/auth/users/${ncId}`)).data.caregiver);
await nc.login(coordEmail,'coordpass123');
check('after re-login the new role applies',nc.user.role==='caregiver'&&(await nc.call('/api/auth/users')).status===403);

// ---------- Activation / suspension ----------
check('admin suspends account',(await admin.call(`/api/auth/users/${ncId}`,'PATCH',{status:'inactive'})).data.user?.status==='inactive');
check('suspended user: session rejected',(await nc.call('/api/auth/me')).status===401);
check('suspended user: protected endpoints rejected',(await nc.call('/api/tasks')).status===401);
check('suspended user: cannot log in',(await new Client().call('/api/auth/login','POST',{email:coordEmail,password:'coordpass123'})).status===403);
check('filter inactive finds suspended user',(await admin.call('/api/auth/users?status=inactive')).data.users.some(u=>u.id===ncId));
check('admin reactivates account',(await admin.call(`/api/auth/users/${ncId}`,'PATCH',{status:'active'})).data.user?.status==='active'&&(await nc.login(coordEmail,'coordpass123')).status===200);
check('invalid status rejected',(await admin.call(`/api/auth/users/${ncId}`,'PATCH',{status:'deleted'})).status===400);

// ---------- Admin protection + bootstrap closure ----------
check('admin cannot deactivate themselves',(await admin.call(`/api/auth/users/${admin.user.id}`,'PATCH',{status:'inactive'})).status===400);
check('admin cannot demote themselves',(await admin.call(`/api/auth/users/${admin.user.id}`,'PATCH',{role:'coordinator'})).status===400);
const a2Email=`admin2-${uniq}@t.local`; const a2c=(await admin.call('/api/auth/users','POST',{name:'Second Admin',email:a2Email,role:'admin'})).data.setup_code;
await anon.call('/api/auth/reset-password','POST',{email:a2Email,reset_code:a2c,password:'admin2pass123'});
const a2=new Client(); check('privileged admin created by existing admin can log in',(await a2.login(a2Email,'admin2pass123')).status===200&&a2.user.role==='admin');
check('second admin can suspend the first',(await a2.call(`/api/auth/users/${admin.user.id}`,'PATCH',{status:'inactive'})).status===200&&(await admin.call('/api/auth/me')).status===401);
check('second admin restores the first',(await a2.call(`/api/auth/users/${admin.user.id}`,'PATCH',{status:'active'})).status===200&&(await admin.login('admin@demo.local','admin123')).status===200);
check('setup-status: bootstrap closed',(await anon.call('/api/auth/setup-status')).data.needs_admin===false);
check('public admin registration refused',(await anon.call('/api/auth/register','POST',{name:'X',email:`boot-${uniq}@t.local`,password:'longenough1',role:'admin'})).status===403);
check('bootstrap flag cannot be reopened via settings',(await admin.call('/api/settings','PUT',{admin_bootstrap_closed:'false'})).status===403);
check('bootstrap flag stored as closed',(await admin.call('/api/settings')).data.settings.some(x=>x.key==='admin_bootstrap_closed'&&x.value==='true'));

// ---------- Audit log ----------
const logs=async q=>(await admin.call(`/api/audit-logs?page_size=100&${q}`)).data;
const rcLog=(await logs('action=role_change')).audit_logs.find(a=>a.entity_id===ncId);
check('role change audited with actor and from/to',rcLog&&rcLog.user_id===admin.user.id&&/"from":"coordinator"/.test(rcLog.details)&&/"to":"caregiver"/.test(rcLog.details)&&rcLog.actor_name==='Admin User',rcLog);
check('user creation audited',(await logs('action=user_create')).audit_logs.some(a=>a.entity_id===ncId));
check('user update audited (fields only, no values)',(await logs('action=user_update')).audit_logs.some(a=>a.entity_id===ncId&&/name,phone/.test(a.details)&&!/0311/.test(a.details)));
check('suspension and activation audited',(await logs('action=account_suspend')).audit_logs.some(a=>a.entity_id===ncId)&&(await logs('action=account_activate')).audit_logs.some(a=>a.entity_id===ncId));
check('settings change attempt audited',(await logs('action=authorization_denied')).audit_logs.some(a=>a.entity_type==='settings'));
const everything=JSON.stringify((await logs('')).audit_logs)+JSON.stringify((await admin.call('/api/audit-logs?page_size=100&page=2')).data);
check('audit log never contains setup/reset codes or passwords',!everything.includes(created.data.setup_code)&&!everything.includes(a2c)&&!/coordpass123|admin2pass123/.test(everything));
check('audit log is paginated with action list',(await logs('')).pages>=1&&Array.isArray((await logs('')).actions));
check('no API to modify or delete audit entries',(await admin.call(`/api/audit-logs/${rcLog?.id}`,'DELETE')).status===404&&(await admin.call(`/api/audit-logs/${rcLog?.id}`,'PUT',{details:'x'})).status===404);

// ---------- Dashboard accuracy (compare with independent queries) ----------
const d=(await admin.call('/api/reports/admin-dashboard')).data.dashboard;
const total=r=>admin.call(`/api/auth/users?page_size=1${r?`&role=${r}`:''}`).then(x=>x.data.total);
check('dashboard: total users matches user list',d.users.total===await total(''),{dash:d.users.total});
let roleOk=true; for(const r of ['admin','coordinator','caregiver','family','elderly']) if(d.users.by_role[r]!==await total(r)) roleOk=false;
check('dashboard: counts per role match user list',roleOk,d.users.by_role);
check('dashboard: elderly profiles match profiles list',d.elderly_profiles===(await admin.call('/api/profiles')).data.profiles.length);
const reqs=(await admin.call('/api/requests')).data.requests;
check('dashboard: pending requests = Submitted',d.requests.pending===reqs.filter(r=>r.status==='Submitted').length);
check('dashboard: active requests = Assigned + In Progress',d.requests.active===reqs.filter(r=>['Assigned','In Progress'].includes(r.status)).length);
check('dashboard: active emergencies match alert list',d.emergencies.active===(await admin.call('/api/emergency')).data.alerts.filter(a=>['Active','New','Acknowledged','Assigned','Responding'].includes(a.status)).length);
check('dashboard: 14 days of registrations, newest today',d.registrations_by_day.length===14&&d.registrations_by_day[13].date===new Date().toISOString().slice(0,10)&&d.registrations_by_day[13].count>=2);
check('dashboard: recent registrations newest first',d.recent_registrations[0].created_at>=d.recent_registrations.at(-1).created_at&&d.recent_registrations.some(u=>u.email===a2Email));
check('dashboard: recent activity from audit log',d.recent_activity.length>0&&!!d.recent_activity[0].action);
const sosBefore=d.emergencies.active;
const pid=(await C.elderly.call('/api/profiles')).data.profiles[0].id;
await C.elderly.call('/api/emergency','POST',{elderly_id:pid,description:'Dashboard test SOS'});
check('dashboard updates live (new SOS counted)',(await admin.call('/api/reports/admin-dashboard')).data.dashboard.emergencies.active===sosBefore+1);

// ---------- Family and caregiver restrictions still hold ----------
check('family cannot read other users\' details',(await C.family.call(`/api/auth/users/${C.elderly.user.id}`)).status===403);
check('caregiver cannot change own role',(await C.caregiver.call(`/api/auth/users/${C.caregiver.user.id}`,'PATCH',{role:'admin'})).status===403);
check('family sees only linked profiles',(await C.family.call('/api/profiles')).data.profiles.every(p=>p.id===pid));

console.log(`\nADMIN TESTS: ${pass} passed, ${fail} failed, ${pass+fail} total`);
process.exit(fail?1:0);
