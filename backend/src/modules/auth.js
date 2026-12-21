import { Router } from 'express'; import bcrypt from 'bcryptjs'; import jwt from 'jsonwebtoken'; import crypto from 'node:crypto';
import { all,get,insert,one,update } from '../db.js';
import { SECRET,ALL_ROLES,activeAdmins,auth,publicUser,requireFields,roles,wrap,audit,notifyRoles,startSession,clearSession,revokeSessions,parseCookies,limiter,rateLimit,validatePassword,validEmail } from '../shared.js';
import { config } from '../config.js';
const r=Router();
const PUBLIC_ROLES=['elderly','family','caregiver'];
const USER_STATUSES=['active','inactive','pending_approval'];
const norm=e=>String(e||'').trim().toLowerCase();
// Used when the email does not exist, so a failed login takes as long as a real bcrypt check.
const DUMMY_HASH=bcrypt.hashSync(crypto.randomBytes(16).toString('hex'),10);

// Login throttling: 10 failures per email+IP and 50 failures per IP in 15 minutes.
const loginByAccount=limiter({ windowMs:15*60*1000, max:10 });
const loginByIp=limiter({ windowMs:15*60*1000, max:50 });

// Anyone may self-register as elderly/family/caregiver. Admin self-registration exists only to
// bootstrap the very first admin. Once any admin exists it is closed PERMANENTLY (a settings
// flag is written and never reopened, even if admins are later removed); further admins and
// coordinators are created/promoted by an existing admin.
const BOOTSTRAP_KEY='admin_bootstrap_closed';
async function closeBootstrap(){ if(!(await one('settings',{key:BOOTSTRAP_KEY}))) await insert('settings',{key:BOOTSTRAP_KEY,value:'true'}); }
const needsAdmin=async()=>{
  if((await one('settings',{key:BOOTSTRAP_KEY}))?.value==='true') return false;
  if(await one('users',{role:'admin'})){ await closeBootstrap(); return false; }
  return true;
};
r.get('/setup-status',wrap(async(req,res)=>{ res.json({needs_admin:await needsAdmin()}); }));
r.post('/register',rateLimit({ windowMs:60*60*1000, max:20 }),wrap(async(req,res)=>{
  const err=requireFields(req.body,['name','email','password','role']); if(err) return res.status(400).json({error:err});
  const email=norm(req.body.email), name=String(req.body.name).trim();
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  if(name.length>100) return res.status(400).json({error:'Name is too long'});
  const pwErr=validatePassword(req.body.password); if(pwErr) return res.status(400).json({error:pwErr});
  if(!ALL_ROLES.includes(req.body.role)) return res.status(400).json({error:'Invalid role'});
  const bootstrapAdmin=req.body.role==='admin'&&await needsAdmin();
  if(!PUBLIC_ROLES.includes(req.body.role)&&!bootstrapAdmin) return res.status(403).json({error:'This role cannot be self-registered. Ask an admin to assign it.'});
  if(await one('users',{email})) return res.status(409).json({error:'Email already registered'});
  const status=req.body.role==='caregiver'?'pending_approval':'active';
  const user=await insert('users',{name,email,phone:String(req.body.phone||'').slice(0,30),role:req.body.role,status,token_version:'0',password_hash:bcrypt.hashSync(String(req.body.password),10)});
  if(user.role==='elderly') await insert('elderly_profiles',{user_id:user.id,address:req.body.address||'',date_of_birth:req.body.date_of_birth||'',assistance_requirements:req.body.assistance_requirements||'',emergency_notes:req.body.emergency_notes||'',blood_group:req.body.blood_group||''});
  if(user.role==='caregiver'){ await insert('caregivers',{user_id:user.id,specialization:req.body.specialization||'General home care',availability:'available',status:'pending_approval'}); await notifyRoles(['admin'],'caregiver_approval','Caregiver approval needed',`${user.name} registered as caregiver and needs approval.`,'users',user.id); }
  await insert('notification_preferences',{user_id:user.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'});
  if(bootstrapAdmin) await closeBootstrap();
  await audit(user.id,bootstrapAdmin?'admin_bootstrap':'register','users',user.id,{ role:user.role, status:user.status, email:user.email });
  res.status(201).json({user:publicUser(user),message:status==='pending_approval'?'Registered. Admin approval is required before caregiver login.':'Registered successfully. Please log in.'});
}));
r.post('/login',wrap(async(req,res)=>{
  const err=requireFields(req.body,['email','password']); if(err) return res.status(400).json({error:err});
  const email=norm(req.body.email), key=`${req.ip}|${email}`;
  const wait=Math.max(loginByAccount.blocked(key),loginByIp.blocked(req.ip));
  if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({error:'Too many failed login attempts. Please wait 15 minutes and try again.',code:'rate_limited'}); }
  const user=await one('users',{email});
  const ok=bcrypt.compareSync(String(req.body.password),user?.password_hash||DUMMY_HASH);
  if(!user||!ok){ loginByAccount.hit(key); loginByIp.hit(req.ip); return res.status(401).json({error:'Invalid email or password'}); }
  if(user.status==='pending_approval') return res.status(403).json({error:'Caregiver account is waiting for admin approval'});
  if(user.status!=='active') return res.status(403).json({error:'Account is inactive. Contact admin.'});
  loginByAccount.reset(key);
  startSession(res,user);
  await audit(user.id,'login','users',user.id,'Logged in');
  res.json({user:publicUser(user)});
}));
// Logout revokes every session of this user (token_version++), not just this browser's cookie,
// so a copied token stops working too.
r.post('/logout',wrap(async(req,res)=>{
  const token=parseCookies(req.headers.cookie)[config.cookieName];
  if(token){ try{ const p=jwt.verify(token,SECRET,{algorithms:['HS256']}); const u=await get('users',String(p.sub)); if(u&&String(u.token_version||'0')===String(p.tv)){ await revokeSessions(u.id); await audit(u.id,'logout','users',u.id,'Logged out (sessions revoked)'); } }catch{} }
  clearSession(res);
  res.json({message:'Logged out'});
}));
r.get('/me',auth,wrap(async(req,res)=>{ res.json({user:req.user}); }));
r.put('/me',auth,wrap(async(req,res)=>{
  const patch={}; if(req.body.name!==undefined){ const n=String(req.body.name).trim(); if(!n||n.length>100) return res.status(400).json({error:'Name must be 1-100 characters'}); patch.name=n; }
  if(req.body.phone!==undefined) patch.phone=String(req.body.phone).slice(0,30);
  const u=await update('users',req.user.id,patch); await audit(req.user.id,'update_profile','users',u.id,'Profile updated'); res.json({user:publicUser(u)});
}));
// Password reset is admin-assisted (no email provider is configured): the user asks for a reset,
// admins are notified in-app, and an admin issues a one-time code from User management.
// reset_token is stored as "<bcrypt hash of code>|<expires ms>|<failed attempts>"; the code itself is never stored.
const RESET_TTL_MS=60*60*1000, RESET_MAX_ATTEMPTS=5;
const RESET_GENERIC='If this email is registered, an admin has been notified. Contact your admin to receive a reset code.';
const parseReset=t=>{ const [hash,exp,tries]=String(t||'').split('|'); return hash&&exp?{hash,exp:Number(exp),tries:Number(tries)||0}:null; };
r.post('/forgot-password',rateLimit({ windowMs:60*60*1000, max:10 }),wrap(async(req,res)=>{
  const user=await one('users',{email:norm(req.body.email)});
  if(user) await notifyRoles(['admin'],'password_reset','Password reset requested',`${user.name} (${user.email}) asked for a password reset. Issue a reset code from User management.`,'users',user.id);
  res.json({message:RESET_GENERIC});
}));
r.post('/reset-password',rateLimit({ windowMs:15*60*1000, max:20 }),wrap(async(req,res)=>{
  const err=requireFields(req.body,['email','reset_code','password']); if(err) return res.status(400).json({error:err});
  const pwErr=validatePassword(req.body.password); if(pwErr) return res.status(400).json({error:pwErr});
  const user=await one('users',{email:norm(req.body.email)});
  const rt=user&&parseReset(user.reset_token);
  if(!rt||Date.now()>rt.exp) return res.status(400).json({error:'Invalid or expired reset code'});
  if(!bcrypt.compareSync(String(req.body.reset_code).trim().toUpperCase(),rt.hash)){
    const tries=rt.tries+1;
    await update('users',user.id,{reset_token:tries>=RESET_MAX_ATTEMPTS?'':`${rt.hash}|${rt.exp}|${tries}`});
    return res.status(400).json({error:'Invalid or expired reset code'});
  }
  await update('users',user.id,{password_hash:bcrypt.hashSync(String(req.body.password),10),reset_token:''});
  await revokeSessions(user.id); // a reset ends every existing session
  await audit(user.id,'reset_password','users',user.id,'Password reset with admin-issued code; sessions revoked');
  res.json({message:'Password reset successfully. Please log in.'});
}));
r.post('/users/:id/reset-code',auth,roles('admin'),wrap(async(req,res)=>{
  const u=await get('users',req.params.id); if(!u) return res.status(404).json({error:'User not found'});
  const { code, expires_at }=await issueCode(u.id);
  await audit(req.user.id,'issue_reset_code','users',u.id,{ email:u.email, by:req.user.email });
  res.json({reset_code:code,expires_at,message:`Give this code to ${u.name}. It works once and expires in 1 hour.`});
}));
// ---------- User management (admin; coordinators get read-only access) ----------
// Last login / last activity come from the audit log (no extra columns needed).
async function activityIndex(){
  const idx={};
  for(const a of await all('audit_logs')){ if(!a.user_id) continue; const e=idx[a.user_id]||(idx[a.user_id]={});
    if(!e.last_activity_at||a.created_at>e.last_activity_at) e.last_activity_at=a.created_at;
    if(a.action==='login'&&(!e.last_login_at||a.created_at>e.last_login_at)) e.last_login_at=a.created_at; }
  return idx;
}
const withActivity=(u,idx)=>({...publicUser(u),updated_at:u.updated_at,last_login_at:idx[u.id]?.last_login_at||null,last_activity_at:idx[u.id]?.last_activity_at||null});

r.get('/users',auth,roles('admin','coordinator'),wrap(async(req,res)=>{
  const q=String(req.query.q||'').trim().toLowerCase();
  const role=req.query.role, status=req.query.status;
  if(role&&!ALL_ROLES.includes(role)) return res.status(400).json({error:'Invalid role filter'});
  if(status&&!USER_STATUSES.includes(status)) return res.status(400).json({error:'Invalid status filter'});
  const pageSize=Math.min(Math.max(parseInt(req.query.page_size)||20,1),100);
  let rows=await all('users');
  if(q) rows=rows.filter(u=>String(u.name||'').toLowerCase().includes(q)||String(u.email||'').toLowerCase().includes(q));
  if(role) rows=rows.filter(u=>u.role===role);
  if(status) rows=rows.filter(u=>u.status===status);
  rows.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
  const total=rows.length, pages=Math.max(1,Math.ceil(total/pageSize)), page=Math.min(Math.max(parseInt(req.query.page)||1,1),pages);
  const idx=await activityIndex();
  res.json({users:rows.slice((page-1)*pageSize,page*pageSize).map(u=>withActivity(u,idx)),total,page,page_size:pageSize,pages});
}));

r.get('/users/:id',auth,roles('admin','coordinator'),wrap(async(req,res)=>{
  const u=await get('users',req.params.id); if(!u) return res.status(404).json({error:'User not found'});
  const idx=await activityIndex();
  const profile=await one('elderly_profiles',{user_id:u.id});
  const caregiver=await one('caregivers',{user_id:u.id});
  const links=[]; for(const l of await all('family_members',{user_id:u.id})){ const p=await get('elderly_profiles',l.elderly_id); const eu=p?await get('users',p.user_id):null; links.push({id:l.id,elderly_id:l.elderly_id,elderly_name:eu?.name||'',relationship:l.relationship,is_emergency_contact:l.is_emergency_contact,priority:l.priority}); }
  const activity=(await all('audit_logs')).filter(a=>a.user_id===u.id||(a.entity_type==='users'&&a.entity_id===u.id)).slice(0,15);
  res.json({user:withActivity(u,idx),elderly_profile:profile||null,caregiver:caregiver||null,family_links:links,recent_activity:activity});
}));

// Create any user, including admin/coordinator (admin only). No password is chosen by the admin:
// the account gets an unusable random password plus a one-time setup code (same mechanism as
// password reset) that the new user enters on "Forgot password" to choose their own password.
r.post('/users',auth,roles('admin'),wrap(async(req,res)=>{
  const err=requireFields(req.body,['name','email','role']); if(err) return res.status(400).json({error:err});
  const email=norm(req.body.email), name=String(req.body.name).trim();
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  if(name.length>100) return res.status(400).json({error:'Name is too long'});
  if(!ALL_ROLES.includes(req.body.role)) return res.status(400).json({error:'Invalid role'});
  if(await one('users',{email})) return res.status(409).json({error:'Email already registered'});
  const user=await insert('users',{name,email,phone:String(req.body.phone||'').slice(0,30),role:req.body.role,status:'active',token_version:'0',password_hash:bcrypt.hashSync(crypto.randomBytes(32).toString('hex'),10)});
  await ensureRoleRecords(user);
  await insert('notification_preferences',{user_id:user.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'});
  const setup=await issueCode(user.id);
  await audit(req.user.id,'user_create','users',user.id,{ email:user.email, role:user.role, by:req.user.email });
  res.status(201).json({user:publicUser(user),setup_code:setup.code,expires_at:setup.expires_at,message:`Account created. Give ${user.name} this one-time setup code; they choose a password on the "Forgot password" screen. It expires in 1 hour.`});
}));

async function issueCode(userId){
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code=Array.from({length:8},()=>alphabet[crypto.randomInt(alphabet.length)]).join('');
  const exp=Date.now()+RESET_TTL_MS;
  await update('users',userId,{reset_token:`${bcrypt.hashSync(code,10)}|${exp}|0`});
  return {code,expires_at:new Date(exp).toISOString()};
}
// Records each role needs, so a created/promoted user can actually work in that role.
async function ensureRoleRecords(u){
  if(u.role==='caregiver'){ const cg=await one('caregivers',{user_id:u.id}); if(!cg) await insert('caregivers',{user_id:u.id,specialization:'General home care',availability:'available',status:u.status==='active'?'approved':'pending_approval'}); }
  if(u.role==='elderly'&&!(await one('elderly_profiles',{user_id:u.id}))) await insert('elderly_profiles',{user_id:u.id});
}

r.patch('/users/:id',auth,roles('admin'),wrap(async(req,res)=>{
  const b=req.body||{};
  if(b.role!==undefined&&!ALL_ROLES.includes(b.role)) return res.status(400).json({error:'Invalid role'});
  if(b.status!==undefined&&!USER_STATUSES.includes(b.status)) return res.status(400).json({error:'Invalid status'});
  const old=await get('users',req.params.id); if(!old) return res.status(404).json({error:'User not found'});
  const self=old.id===req.user.id;
  if(self&&((b.role&&b.role!=='admin')||(b.status&&b.status!=='active'))) { await audit(req.user.id,'authorization_denied','users',old.id,{ reason:'self admin removal', requested_role:b.role, requested_status:b.status }); return res.status(400).json({error:'You cannot remove your own admin access.'}); }
  const patch={};
  if(b.name!==undefined){ const n=String(b.name).trim(); if(!n||n.length>100) return res.status(400).json({error:'Name must be 1-100 characters'}); patch.name=n; }
  if(b.phone!==undefined) patch.phone=String(b.phone).slice(0,30);
  if(b.email!==undefined){ const e=norm(b.email); if(!validEmail(e)) return res.status(400).json({error:'Please enter a valid email address'}); const other=await one('users',{email:e}); if(other&&other.id!==old.id) return res.status(409).json({error:'Email already registered'}); patch.email=e; }
  if(b.role) patch.role=b.role; if(b.status) patch.status=b.status;
  // Never leave the system without an active administrator.
  const losesAdmin=old.role==='admin'&&old.status==='active'&&((patch.role&&patch.role!=='admin')||(patch.status&&patch.status!=='active'));
  if(losesAdmin&&(await activeAdmins()).filter(a=>a.id!==old.id).length===0) return res.status(400).json({error:'At least one active administrator must remain. Promote another admin first.'});
  const u=await update('users',old.id,patch);
  await ensureRoleRecords(u);
  if(u.role==='caregiver'&&patch.status==='active'){ const cg=await one('caregivers',{user_id:u.id}); if(cg) await update('caregivers',cg.id,{status:'approved'}); }
  // Email, role or status changes end the user's sessions so they take effect everywhere.
  if(u.role!==old.role||u.status!==old.status||u.email!==old.email) await revokeSessions(u.id);
  const by=req.user.email;
  if(u.role!==old.role) await audit(req.user.id,'role_change','users',u.id,{ from:old.role, to:u.role, by });
  if(u.status!==old.status) await audit(req.user.id,u.status==='active'?'account_activate':'account_suspend','users',u.id,{ from:old.status, to:u.status, by });
  const changed=['name','phone','email'].filter(k=>patch[k]!==undefined&&patch[k]!==old[k]);
  if(changed.length) await audit(req.user.id,'user_update','users',u.id,{ fields:changed.join(','), by });
  res.json({user:publicUser(u)});
}));
export default r;
