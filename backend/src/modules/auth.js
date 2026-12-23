import { Router } from 'express'; import bcrypt from 'bcryptjs'; import jwt from 'jsonwebtoken'; import crypto from 'node:crypto';
import { all,get,insert,one,update } from '../db.js';
import { SECRET,ALL_ROLES,activeAdmins,auth,publicUser,requireFields,roles,wrap,audit,notifyRoles,startSession,clearSession,revokeSessions,parseCookies,limiter,rateLimit,validatePassword,validEmail } from '../shared.js';
import { config } from '../config.js';
import { isEmailConfigured, sendPasswordResetEmail } from '../email.js';
import { getAuthProvider } from '../authProvider.js';
const r=Router();
const PUBLIC_ROLES=['elderly','family','caregiver'];
const USER_STATUSES=['active','inactive','pending_approval'];
const norm=e=>String(e||'').trim().toLowerCase();
const isProviderMode=()=>config.authMode==='supabase'||config.authMode==='local';
// Case-insensitive lookup safe against legacy mixed-case emails (SQLite & Supabase).
async function findUserByEmail(email){
  const target=norm(email);
  const exact=await one('users',{email:target});
  if(exact) return exact;
  return (await all('users')).find(u=>norm(u.email)===target)||null;
}
async function findUserByAuthId(authUserId){
  if(!authUserId) return null;
  return one('users',{auth_user_id:String(authUserId)});
}
const publicUserSafe=u=>u&&({...publicUser(u),...(u.auth_provider?{auth_provider:u.auth_provider}:{}),email_verified:Boolean(u.email_verified_at)});
// Used when the email does not exist, so a failed login takes as long as a real bcrypt check.
const DUMMY_HASH=bcrypt.hashSync(crypto.randomBytes(16).toString('hex'),10);

// Login throttling: 10 failures per email+IP and 50 failures per IP in 15 minutes.
const loginByAccount=limiter({ windowMs:15*60*1000, max:10 });
const loginByIp=limiter({ windowMs:15*60*1000, max:50 });
const forgotByEmail=limiter({ windowMs:15*60*1000, max:3 });
const resetByEmail=limiter({ windowMs:15*60*1000, max:10 });
const verifyByEmail=limiter({ windowMs:15*60*1000, max:10 });
const resendByEmail=limiter({ windowMs:15*60*1000, max:3 });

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
r.get('/setup-status',wrap(async(req,res)=>{ res.json({needs_admin:await needsAdmin(),auth_mode:config.authMode}); }));

r.post('/register',rateLimit({ windowMs:60*60*1000, max:20 }),wrap(async(req,res)=>{
  const err=requireFields(req.body,['name','email','password','role']); if(err) return res.status(400).json({error:err});
  const email=norm(req.body.email), name=String(req.body.name).trim();
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  if(name.length>100) return res.status(400).json({error:'Name is too long'});
  const pwErr=validatePassword(req.body.password); if(pwErr) return res.status(400).json({error:pwErr});
  if(!ALL_ROLES.includes(req.body.role)) return res.status(400).json({error:'Invalid role'});
  const bootstrapAdmin=req.body.role==='admin'&&await needsAdmin();
  if(!PUBLIC_ROLES.includes(req.body.role)&&!bootstrapAdmin) return res.status(403).json({error:'This role cannot be self-registered. Ask an admin to assign it.'});
  if(await findUserByEmail(email)) return res.status(409).json({error:'Email already registered'});
  const status=req.body.role==='caregiver'?'pending_approval':'active';

  // --- Supabase Auth / Local provider mode (email verification required) ---
  if(isProviderMode()){
    const provider=getAuthProvider();
    let createdAuth;
    try{
      createdAuth=await provider.signUp({ email, password:String(req.body.password) });
    }catch(e){
      return res.status(e.status||400).json({error:e.message,code:e.code||'auth_error'});
    }
    let user;
    try{
      user=await insert('users',{
        name,
        email,
        phone:String(req.body.phone||'').slice(0,30),
        role:req.body.role,
        status,
        token_version:'0',
        password_hash:null,
        auth_user_id:createdAuth.authUserId,
        auth_provider:provider.mode,
        email_verified_at:createdAuth.emailConfirmedAt||null,
      });
    }catch(e){
      // Compensation: never leave an orphaned auth.users account behind if DB insert fails.
      await provider.adminDeleteUser(createdAuth.authUserId);
      throw e;
    }
    if(user.role==='elderly') await insert('elderly_profiles',{user_id:user.id,address:req.body.address||'',date_of_birth:req.body.date_of_birth||'',assistance_requirements:req.body.assistance_requirements||'',emergency_notes:req.body.emergency_notes||'',blood_group:req.body.blood_group||''});
    if(user.role==='caregiver'){ await insert('caregivers',{user_id:user.id,specialization:req.body.specialization||'General home care',availability:'available',status:'pending_approval'}); await notifyRoles(['admin'],'caregiver_approval','Caregiver approval needed',`${user.name} registered as caregiver and needs approval.`,'users',user.id); }
    await insert('notification_preferences',{user_id:user.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'});
    if(bootstrapAdmin) await closeBootstrap();
    await audit(user.id,bootstrapAdmin?'admin_bootstrap':'register','users',user.id,{ role:user.role, status:user.status, email:user.email, auth_provider:provider.mode });
    const message=status==='pending_approval'
      ?'Registered. Verify your email using the 6-digit code we sent. Admin approval is also required before caregiver login.'
      :'Registered successfully. Enter the 6-digit verification code sent to your email to activate sign-in.';
    return res.status(201).json({user:publicUserSafe(user),requires_email_verification:true,email:user.email,message});
  }

  // --- Legacy rollback mode (AUTH_MODE=legacy) ---
  const user=await insert('users',{name,email,phone:String(req.body.phone||'').slice(0,30),role:req.body.role,status,token_version:'0',password_hash:bcrypt.hashSync(String(req.body.password),10)});  // auth_provider omitted: column exists only after Migration 003 (its default is 'legacy')
  if(user.role==='elderly') await insert('elderly_profiles',{user_id:user.id,address:req.body.address||'',date_of_birth:req.body.date_of_birth||'',assistance_requirements:req.body.assistance_requirements||'',emergency_notes:req.body.emergency_notes||'',blood_group:req.body.blood_group||''});
  if(user.role==='caregiver'){ await insert('caregivers',{user_id:user.id,specialization:req.body.specialization||'General home care',availability:'available',status:'pending_approval'}); await notifyRoles(['admin'],'caregiver_approval','Caregiver approval needed',`${user.name} registered as caregiver and needs approval.`,'users',user.id); }
  await insert('notification_preferences',{user_id:user.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'});
  if(bootstrapAdmin) await closeBootstrap();
  await audit(user.id,bootstrapAdmin?'admin_bootstrap':'register','users',user.id,{ role:user.role, status:user.status, email:user.email });
  res.status(201).json({user:publicUser(user),message:status==='pending_approval'?'Registered. Admin approval is required before caregiver login.':'Registered successfully. Please log in.'});
}));

// Email verification (6-digit OTP) for new registrations in supabase/local mode.
r.post('/verify-email',rateLimit({ windowMs:15*60*1000, max:20 }),wrap(async(req,res)=>{
  if(!isProviderMode()) return res.status(400).json({error:'Email verification is not enabled in legacy authentication mode.'});
  const err=requireFields(req.body,['email','token']); if(err) return res.status(400).json({error:err});
  const email=norm(req.body.email);
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  const wait=verifyByEmail.blocked(email);
  if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({error:'Too many verification attempts. Please wait and try again.',code:'rate_limited'}); }
  verifyByEmail.hit(email);
  const provider=getAuthProvider();
  let verified;
  try{
    verified=await provider.verifyEmailOtp({ email, token:String(req.body.token).trim() });
  }catch(e){
    return res.status(e.status||400).json({error:e.message,code:e.code||'invalid_otp'});
  }
  const user=await findUserByAuthId(verified.authUserId)||await findUserByEmail(email);
  if(user&&(!user.auth_user_id||user.auth_user_id===verified.authUserId)){
    await update('users',user.id,{
      auth_user_id:verified.authUserId,
      auth_provider:provider.mode,
      email_verified_at:verified.emailConfirmedAt||new Date().toISOString(),
    });
    await audit(user.id,'email_verified','users',user.id,{ auth_provider:provider.mode });
  }
  const message=user?.status==='pending_approval'
    ?'Email verified. Your caregiver account is still waiting for admin approval.'
    :'Email verified successfully. You can now sign in.';
  res.json({verified:true,message});
}));

r.post('/resend-verification',rateLimit({ windowMs:60*60*1000, max:10 }),wrap(async(req,res)=>{
  if(!isProviderMode()) return res.status(400).json({error:'Email verification is not enabled in legacy authentication mode.'});
  const email=norm(req.body?.email);
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  const wait=resendByEmail.blocked(email);
  if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({error:'Too many verification requests for this email. Please wait and try again.',code:'rate_limited'}); }
  resendByEmail.hit(email);
  const generic='If this email is registered and unverified, we have sent a new 6-digit verification code.';
  try{
    await getAuthProvider().resendEmailVerification({ email });
  }catch(e){
    return res.status(e.status||502).json({error:e.message,code:e.code||'email_delivery_failed'});
  }
  res.json({message:generic});
}));

r.post('/login',wrap(async(req,res)=>{
  const err=requireFields(req.body,['email','password']); if(err) return res.status(400).json({error:err});
  const email=norm(req.body.email), key=`${req.ip}|${email}`;
  const wait=Math.max(loginByAccount.blocked(key),loginByIp.blocked(req.ip));
  if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({error:'Too many failed login attempts. Please wait 15 minutes and try again.',code:'rate_limited'}); }

  // --- Supabase Auth / Local provider mode ---
  if(isProviderMode()){
    const provider=getAuthProvider();
    const authRes=await provider.signIn({ email, password:String(req.body.password) });
    if(!authRes.ok){
      if(authRes.errorCode==='email_not_verified'){
        return res.status(403).json({error:authRes.message,code:'email_not_verified',email});
      }
      if(authRes.errorCode==='account_banned'){
        return res.status(403).json({error:'Account is inactive. Contact admin.',code:'account_inactive'});
      }
      loginByAccount.hit(key); loginByIp.hit(req.ip);
      return res.status(authRes.status===429?429:401).json({error:authRes.status===429?authRes.message:'Invalid email or password'});
    }
    // Always load authorization (role/status/id) strictly from public.users, never auth metadata.
    const user=await findUserByAuthId(authRes.authUserId);
    if(!user){
      // Never auto-provision a ghost app user or silently trust unlinked accounts.
      return res.status(403).json({error:'This account is not linked to an application profile. Contact an administrator.'});
    }
    if(user.status==='pending_approval') return res.status(403).json({error:'Caregiver account is waiting for admin approval'});
    if(user.status!=='active') return res.status(403).json({error:'Account is inactive. Contact admin.'});
    if(authRes.emailConfirmedAt&&!user.email_verified_at){
      await update('users',user.id,{email_verified_at:authRes.emailConfirmedAt});
    }
    loginByAccount.reset(key);
    startSession(res,user);
    await audit(user.id,'login','users',user.id,{ auth_provider:provider.mode });
    return res.json({user:publicUserSafe(user)});
  }

  // --- Legacy rollback mode (AUTH_MODE=legacy) ---
  const user=await findUserByEmail(email);
  const ok=bcrypt.compareSync(String(req.body.password),user?.password_hash||DUMMY_HASH);
  if(!user||!ok){ loginByAccount.hit(key); loginByIp.hit(req.ip); return res.status(401).json({error:'Invalid email or password'}); }
  if(user.status==='pending_approval') return res.status(403).json({error:'Caregiver account is waiting for admin approval'});
  if(user.status!=='active') return res.status(403).json({error:'Account is inactive. Contact admin.'});
  loginByAccount.reset(key);
  startSession(res,user);
  await audit(user.id,'login','users',user.id,'Logged in');
  res.json({user:publicUser(user)});
}));

// Logout revokes every session of this user (token_version++ plus provider global signOut),
// not just this browser's cookie, so a copied token stops working too.
r.post('/logout',wrap(async(req,res)=>{
  const token=parseCookies(req.headers.cookie)[config.cookieName];
  if(token){
    try{
      const p=jwt.verify(token,SECRET,{algorithms:['HS256']});
      const u=await get('users',String(p.sub));
      if(u&&String(u.token_version||'0')===String(p.tv)){
        await revokeSessions(u.id);
        if(isProviderMode()&&u.auth_user_id) await getAuthProvider().adminRevokeSessions(u.auth_user_id);
        await audit(u.id,'logout','users',u.id,'Logged out (sessions revoked)');
      }
    }catch{}
  }
  clearSession(res);
  res.json({message:'Logged out'});
}));
r.get('/me',auth,wrap(async(req,res)=>{ res.json({user:req.user}); }));
r.put('/me',auth,wrap(async(req,res)=>{
  const patch={}; if(req.body.name!==undefined){ const n=String(req.body.name).trim(); if(!n||n.length>100) return res.status(400).json({error:'Name must be 1-100 characters'}); patch.name=n; }
  if(req.body.phone!==undefined) patch.phone=String(req.body.phone).slice(0,30);
  const u=await update('users',req.user.id,patch); await audit(req.user.id,'update_profile','users',u.id,'Profile updated'); res.json({user:publicUser(u)});
}));

// Self-service password reset:
//   - In supabase/local mode: Supabase Auth sends a 6-digit OTP via Custom SMTP (Resend).
//     Plaintext OTPs are never stored, logged, audited, or returned.
//   - In legacy mode: existing Resend code flow + users.reset_token bcrypt hash remains for rollback.
const RESET_EMAIL_TTL_MS=10*60*1000, ADMIN_RESET_TTL_MS=60*60*1000, RESET_MAX_ATTEMPTS=5;
const RESET_GENERIC_PROVIDER='If this email is registered, we have sent a 6-digit password reset code to your inbox.';
const RESET_GENERIC_LEGACY='If this email is registered, we have sent a 6-digit password-reset code to your inbox. The code expires in 10 minutes.';
const parseReset=t=>{ const [hash,exp,tries]=String(t||'').split('|'); return hash&&exp?{hash,exp:Number(exp),tries:Number(tries)||0}:null; };
// Codes are 6 digits; accept what users paste from email ("482 915", "482-915").
const normalizeResetCode=c=>String(c||'').replace(/[\s-]+/g,'').toUpperCase();

r.post('/forgot-password',rateLimit({ windowMs:60*60*1000, max:10 }),wrap(async(req,res)=>{
  const email=norm(req.body?.email);
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  const wait=forgotByEmail.blocked(email);
  if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({error:'Too many password reset requests for this email. Please wait and try again.',code:'rate_limited'}); }
  forgotByEmail.hit(email);

  if(isProviderMode()){
    try{
      await getAuthProvider().sendPasswordResetOtp({ email });
    }catch(err){
      console.error('Password reset OTP delivery failed:',err.code||'unknown');
      return res.status(err.status||502).json({error:'Unable to send password reset email right now. Please try again later or contact your administrator.'});
    }
    const existing=await findUserByEmail(email);
    if(existing) await audit(existing.id,'password_reset_requested','users',existing.id,{ channel:'supabase_otp' });
    return res.json({message:RESET_GENERIC_PROVIDER});
  }

  // Legacy mode (AUTH_MODE=legacy rollback)
  if(!isEmailConfigured()) return res.status(503).json({error:'Password reset email service is not configured. Please contact your administrator.'});
  const user=await findUserByEmail(email);
  // Self-service for every role (elderly, family, caregiver, ...), no admin involvement.
  // Caregivers still awaiting approval may reset too (login stays blocked until approved);
  // only deactivated accounts are excluded. The response is identical either way.
  if(!user||user.status==='inactive') return res.json({message:RESET_GENERIC_LEGACY});
  const { code }=await issueCode(user.id,RESET_EMAIL_TTL_MS);
  try{
    await sendPasswordResetEmail({ to:user.email, name:user.name, code, expiresMinutes:10 });
  }catch(err){
    await update('users',user.id,{reset_token:''});
    await audit(user.id,'password_reset_email_failed','users',user.id,{ channel:'email' });
    console.error('Password reset email delivery failed:',err.message);
    return res.status(502).json({error:'Unable to send password reset email right now. Please try again later or contact your administrator.'});
  }
  await audit(user.id,'password_reset_requested','users',user.id,{ channel:'email' });
  res.json({message:RESET_GENERIC_LEGACY});
}));

r.post('/reset-password',rateLimit({ windowMs:15*60*1000, max:20 }),wrap(async(req,res)=>{
  const email=norm(req.body?.email);
  const code=req.body?.otp_code ?? req.body?.reset_code;
  const err=requireFields({email,reset_code:code,password:req.body?.password},['email','reset_code','password']);
  if(err) return res.status(400).json({error:err});
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  const pwErr=validatePassword(req.body.password); if(pwErr) return res.status(400).json({error:pwErr});

  if(isProviderMode()){
    const wait=resetByEmail.blocked(email);
    if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({error:'Too many reset attempts. Please wait and try again.',code:'rate_limited'}); }
    resetByEmail.hit(email);
    const provider=getAuthProvider();
    let result;
    try{
      result=await provider.verifyRecoveryOtpAndSetPassword({
        email,
        token:String(code).trim(),
        newPassword:String(req.body.password),
      });
    }catch(e){
      return res.status(e.status||400).json({error:e.message,code:e.code||'invalid_otp'});
    }
    // Link auth_user_id only if previously unlinked and normalized email matches (ownership proven via inbox OTP).
    const user=await findUserByAuthId(result.authUserId)||await findUserByEmail(email);
    if(user){
      if(user.auth_user_id&&user.auth_user_id!==result.authUserId){
        return res.status(409).json({error:'Account identity conflict detected. Contact an administrator.'});
      }
      await update('users',user.id,{
        auth_user_id:result.authUserId,
        auth_provider:provider.mode,
        email_verified_at:result.emailConfirmedAt||user.email_verified_at||new Date().toISOString(),
        reset_token:'',
      });
      await revokeSessions(user.id);
      await audit(user.id,'reset_password','users',user.id,{ auth_provider:provider.mode });
    }
    return res.json({message:'Password reset successfully. Please sign in.'});
  }

  // Legacy mode (AUTH_MODE=legacy rollback)
  const INVALID_CODE='Invalid or expired reset code. Request a new code and use the most recent email.';
  const wait=resetByEmail.blocked(email);
  if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({error:'Too many reset attempts. Please wait and try again.',code:'rate_limited'}); }
  resetByEmail.hit(email);
  const user=await findUserByEmail(email);
  const rt=user&&parseReset(user.reset_token);
  if(!rt) return res.status(400).json({error:INVALID_CODE,code:'invalid_code'});
  if(Date.now()>rt.exp){
    await update('users',user.id,{reset_token:''});
    return res.status(400).json({error:'This reset code has expired. Please request a new code.',code:'expired_code'});
  }
  if(!bcrypt.compareSync(normalizeResetCode(code),rt.hash)){
    const tries=rt.tries+1;
    await update('users',user.id,{reset_token:tries>=RESET_MAX_ATTEMPTS?'':`${rt.hash}|${rt.exp}|${tries}`});
    return res.status(400).json({error:INVALID_CODE,code:'invalid_code'});
  }
  await update('users',user.id,{password_hash:bcrypt.hashSync(String(req.body.password),10),reset_token:''});
  resetByEmail.reset(email);
  await revokeSessions(user.id); // a reset ends every existing session
  await audit(user.id,'reset_password','users',user.id,'Password reset with one-time code; sessions revoked');
  res.json({message:'Password reset successfully. Please log in.'});
}));

// Admin triggers a Supabase Auth password setup / reset email (no plaintext code ever returned).
r.post('/users/:id/send-reset-email',auth,roles('admin'),wrap(async(req,res)=>{
  if(!isProviderMode()) return res.status(400).json({error:'Use the legacy reset-code action while AUTH_MODE=legacy.'});
  const u=await get('users',req.params.id); if(!u) return res.status(404).json({error:'User not found'});
  const provider=getAuthProvider();
  // Ensure an unlinked legacy user has an unverified auth account before sending recovery OTP.
  if(!u.auth_user_id){
    const existing=await provider.adminFindUserByEmail(u.email);
    const authUser=existing||await provider.adminCreateUser({ email:u.email, emailConfirm:false });
    await update('users',u.id,{ auth_user_id:authUser.authUserId, auth_provider:provider.mode, email_verified_at:authUser.emailConfirmedAt||null });
  }
  try{
    await provider.sendPasswordResetOtp({ email:u.email });
  }catch(e){
    return res.status(e.status||502).json({error:e.message||'Unable to send reset email right now.'});
  }
  await audit(req.user.id,'admin_send_reset_email','users',u.id,{ email:u.email, by:req.user.email });
  res.json({message:`Password setup/reset code sent to ${u.email}.`});
}));

// Legacy emergency fallback endpoint (active only while AUTH_MODE=legacy).
r.post('/users/:id/reset-code',auth,roles('admin'),wrap(async(req,res)=>{
  if(isProviderMode()) return res.status(410).json({error:'Plaintext reset codes are disabled under Supabase Auth. Use "Send password reset email" instead.',code:'use_send_reset_email'});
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
const withActivity=(u,idx)=>({...publicUserSafe(u),updated_at:u.updated_at,last_login_at:idx[u.id]?.last_login_at||null,last_activity_at:idx[u.id]?.last_activity_at||null});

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
  res.json({user:withActivity(u,idx),elderly_profile:profile||null,caregiver:caregiver||null,family_links:links,recent_activity:activity,auth_mode:config.authMode});
}));

// Create any user, including admin/coordinator (admin only). No password is chosen by the admin.
r.post('/users',auth,roles('admin'),wrap(async(req,res)=>{
  const err=requireFields(req.body,['name','email','role']); if(err) return res.status(400).json({error:err});
  const email=norm(req.body.email), name=String(req.body.name).trim();
  if(!validEmail(email)) return res.status(400).json({error:'Please enter a valid email address'});
  if(name.length>100) return res.status(400).json({error:'Name is too long'});
  if(!ALL_ROLES.includes(req.body.role)) return res.status(400).json({error:'Invalid role'});
  if(await findUserByEmail(email)) return res.status(409).json({error:'Email already registered'});

  if(isProviderMode()){
    const provider=getAuthProvider();
    let createdAuth;
    try{
      // Never auto-verify email ownership: emailConfirm=false until user completes OTP from their inbox.
      createdAuth=await provider.adminCreateUser({ email, emailConfirm:false });
    }catch(e){
      return res.status(e.status||400).json({error:e.message,code:e.code||'auth_error'});
    }
    let user;
    try{
      user=await insert('users',{
        name,
        email,
        phone:String(req.body.phone||'').slice(0,30),
        role:req.body.role,
        status:'active',
        token_version:'0',
        password_hash:null,
        auth_user_id:createdAuth.authUserId,
        auth_provider:provider.mode,
        email_verified_at:null,
      });
    }catch(e){
      await provider.adminDeleteUser(createdAuth.authUserId);
      throw e;
    }
    await ensureRoleRecords(user);
    await insert('notification_preferences',{user_id:user.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'});
    let setupEmailSent=false;
    try{
      await provider.sendPasswordResetOtp({ email:user.email });
      setupEmailSent=true;
    }catch{}
    await audit(req.user.id,'user_create','users',user.id,{ email:user.email, role:user.role, by:req.user.email, auth_provider:provider.mode, setup_email_sent:setupEmailSent });
    return res.status(201).json({
      user:publicUserSafe(user),
      setup_email_sent:setupEmailSent,
      message:setupEmailSent
        ?`Account created. A 6-digit password setup code has been sent to ${user.email}.`
        :`Account created, but the setup email could not be sent right now. Use "Send password reset email" in user details.`,
    });
  }

  // Legacy mode (AUTH_MODE=legacy rollback)
  const user=await insert('users',{name,email,phone:String(req.body.phone||'').slice(0,30),role:req.body.role,status:'active',token_version:'0',password_hash:bcrypt.hashSync(crypto.randomBytes(32).toString('hex'),10)});  // auth_provider omitted: column exists only after Migration 003 (its default is 'legacy')
  await ensureRoleRecords(user);
  await insert('notification_preferences',{user_id:user.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'});
  const setup=await issueCode(user.id);
  await audit(req.user.id,'user_create','users',user.id,{ email:user.email, role:user.role, by:req.user.email });
  res.status(201).json({user:publicUser(user),setup_code:setup.code,expires_at:setup.expires_at,message:`Account created. Give ${user.name} this one-time setup code; they choose a password on the "Forgot password" screen. It expires in 1 hour.`});
}));

async function issueCode(userId,ttlMs=ADMIN_RESET_TTL_MS){
  // 6-digit numeric one-time code (000000-999999) from a cryptographically secure RNG.
  // Brute force is bounded by: 5 wrong tries per code, 10/15min attempts per email, short expiry.
  const code=String(crypto.randomInt(0,1_000_000)).padStart(6,'0');
  const exp=Date.now()+ttlMs;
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
  if(b.email!==undefined){ const e=norm(b.email); if(!validEmail(e)) return res.status(400).json({error:'Please enter a valid email address'}); const other=await findUserByEmail(e); if(other&&other.id!==old.id) return res.status(409).json({error:'Email already registered'}); patch.email=e; }
  if(b.role) patch.role=b.role; if(b.status) patch.status=b.status;
  // Never leave the system without an active administrator.
  const losesAdmin=old.role==='admin'&&old.status==='active'&&((patch.role&&patch.role!=='admin')||(patch.status&&patch.status!=='active'));
  if(losesAdmin&&(await activeAdmins()).filter(a=>a.id!==old.id).length===0) return res.status(400).json({error:'At least one active administrator must remain. Promote another admin first.'});

  // Sync email / ban changes to Supabase Auth before finalizing DB update.
  if(isProviderMode()&&old.auth_user_id){
    const provider=getAuthProvider();
    const authPatch={};
    if(patch.email&&patch.email!==norm(old.email)) authPatch.email=patch.email;
    if(patch.status&&patch.status!==old.status) authPatch.banDuration=patch.status==='inactive'?'876000h':'none';
    if(Object.keys(authPatch).length){
      try{ await provider.adminUpdateUser(old.auth_user_id,authPatch); }
      catch(e){ return res.status(e.status||400).json({error:e.message}); }
    }
  }

  const u=await update('users',old.id,patch);
  await ensureRoleRecords(u);
  if(u.role==='caregiver'&&patch.status==='active'){ const cg=await one('caregivers',{user_id:u.id}); if(cg) await update('caregivers',cg.id,{status:'approved'}); }
  // Email, role or status changes end the user's sessions so they take effect everywhere.
  if(u.role!==old.role||u.status!==old.status||u.email!==old.email){
    await revokeSessions(u.id);
    if(isProviderMode()&&u.auth_user_id) await getAuthProvider().adminRevokeSessions(u.auth_user_id);
  }
  const by=req.user.email;
  if(u.role!==old.role) await audit(req.user.id,'role_change','users',u.id,{ from:old.role, to:u.role, by });
  if(u.status!==old.status) await audit(req.user.id,u.status==='active'?'account_activate':'account_suspend','users',u.id,{ from:old.status, to:u.status, by });
  const changed=['name','phone','email'].filter(k=>patch[k]!==undefined&&patch[k]!==old[k]);
  if(changed.length) await audit(req.user.id,'user_update','users',u.id,{ fields:changed.join(','), by });
  res.json({user:publicUserSafe(u)});
}));
export default r;
