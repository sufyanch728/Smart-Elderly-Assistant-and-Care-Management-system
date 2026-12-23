const base=process.env.API_BASE||'http://127.0.0.1:4000';
// Sessions are httpOnly cookies: keep one cookie per role and send the CSRF header on every call.
let pass=0,fail=0; const cookies={};
function check(name,cond,extra=''){ if(cond){pass++;console.log('PASS',name);}else{fail++;console.log('FAIL',name,extra);} }
async function call(path,method='GET',body,role){
  const res=await fetch(base+path,{method,headers:{'Content-Type':'application/json','X-Requested-With':'CareConnect',...(role&&cookies[role]?{Cookie:cookies[role]}:{})},body:body?JSON.stringify(body):undefined});
  const set=res.headers.get('set-cookie'); if(set&&role!==undefined) cookies[role]=set.split(';')[0];
  const text=await res.text(); let data; try{data=JSON.parse(text)}catch{data=text}
  return {status:res.status,data,headers:res.headers};
}
const health=await call('/api/health'); check('health 200',health.status===200&&health.data.status==='ok');
for(const [role,email,password] of [['elderly','elderly@demo.local','elderly123'],['family','family@demo.local','family123'],['caregiver','caregiver@demo.local','caregiver123'],['coordinator','coordinator@demo.local','coordinator123'],['admin','admin@demo.local','admin123']]){
  const r=await call('/api/auth/login','POST',{email,password},role); check(`login ${role}`,r.status===200&&!!cookies[role]&&!!r.data.user);
}
check('wrong password rejected',(await call('/api/auth/login','POST',{email:'elderly@demo.local',password:'wrong'})).status===401);
const profiles=await call('/api/profiles','GET',null,'elderly'); const pid=profiles.data.profiles?.[0]?.id; check('elderly profile',!!pid);
const created=await call('/api/requests','POST',{elderly_id:pid,category:'Shopping',description:'API test grocery request',priority:'normal'},'elderly');
check('create request',created.status===201&&created.data.request.status==='Submitted');
const rid=created.data.request.id;
const cgs=await call('/api/caregivers','GET',null,'coordinator'); const cg=cgs.data.caregivers.find(c=>c.email==='caregiver@demo.local');
const assigned=await call(`/api/requests/${rid}/assign`,'POST',{caregiver_id:cg.id},'coordinator');
check('assign request creates task',assigned.status===200&&assigned.data.request.status==='Assigned'&&!!assigned.data.task.id);
const tid=assigned.data.task.id;
check('task accept',(await call(`/api/tasks/${tid}/status`,'PATCH',{action:'accept'},'caregiver')).data.task.status==='Accepted');
check('task start',(await call(`/api/tasks/${tid}/status`,'PATCH',{action:'start',notes:'Started'},'caregiver')).data.task.status==='In Progress');
check('task complete',(await call(`/api/tasks/${tid}/status`,'PATCH',{action:'complete',notes:'Done'},'caregiver')).data.task.status==='Completed');
const sos=await call('/api/emergency','POST',{elderly_id:pid,alert_type:'SOS',description:'API test SOS'},'elderly');
check('SOS create + priority deliveries',sos.status===201&&sos.data.alert.deliveries.length>=2);
check('SOS resolve',(await call(`/api/emergency/${sos.data.alert.id}/resolve`,'PATCH',{outcome:'Safe'},'coordinator')).data.alert.status==='Resolved');
const meds=await call('/api/medications','GET',null,'elderly');
check('medicine mark taken',(await call(`/api/medications/${meds.data.medications[0].id}/record`,'POST',{status:'taken'},'elderly')).status===201);
const appt=await call('/api/appointments','POST',{elderly_id:pid,provider:'Test Clinic',location:'Bahawalpur',appointment_date:new Date(Date.now()+30*86400000).toISOString().slice(0,10),appointment_time:'11:00',reason:'Checkup'},'family');
check('appointment create',appt.status===201);
const trip=await call('/api/transport','POST',{elderly_id:pid,destination:'Test Hospital',pickup_location:'Home',travel_date:new Date(Date.now()+30*86400000).toISOString().slice(0,10),travel_time:'10:00'},'elderly');
check('transport create',trip.status===201);
const notif=await call('/api/notifications','GET',null,'family'); check('notification received',notif.data.notifications.length>0);
const fb=await call('/api/feedback','POST',{request_id:rid,rating:5,comments:'Excellent'},'elderly'); check('feedback',fb.status===201);
const summary=await call('/api/reports/summary','GET',null,'admin'); check('reports summary',summary.status===200&&summary.data.summary.requests>=1);
const csv=await call('/api/reports/export.csv','GET',null,'admin'); check('CSV export',csv.status===200&&String(csv.data).includes('category'));
const audit=await call('/api/audit-logs','GET',null,'admin'); check('audit log entry',audit.data.audit_logs.length>0);
const users=await call('/api/auth/users','GET',null,'admin'); const fam=users.data.users.find(u=>u.email==='family@demo.local');
const mgmt=await call(`/api/auth/users/${fam.id}`,'PATCH',{status:'active'},'admin'); check('user management action',mgmt.status===200&&mgmt.data.user.status==='active');
console.log(`\nAPI TESTS: ${pass} passed, ${fail} failed, ${pass+fail} total`);
process.exit(fail?1:0);
