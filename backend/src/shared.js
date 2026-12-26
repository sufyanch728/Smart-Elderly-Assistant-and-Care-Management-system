import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { all, allIn, get, insert, one, update } from './db.js';
import { config } from './config.js';

export const SECRET = config.jwtSecret;
export const wrap = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
export function avatarFields(u){
  if(!u||!u.avatar_path) return { avatar_url:null, avatar_version:null };
  const v=crypto.createHash('sha256').update(String(u.avatar_path)).digest('hex').slice(0,12);
  return { avatar_url:`/api/users/${u.id}/avatar?v=${v}`, avatar_version:v };
}
export const publicUser = u => u && ({ id:u.id,name:u.name,email:u.email,phone:u.phone,role:u.role,status:u.status,created_at:u.created_at,...avatarFields(u) });
export const ALL_ROLES = ['elderly','family','caregiver','coordinator','admin'];
export const STAFF = ['coordinator','admin'];
export const isStaff = user => STAFF.includes(user?.role);
export const activeAdmins = async () => (await all('users',{role:'admin'})).filter(u=>u.status==='active');

// ---------- Sessions: JWT in an httpOnly cookie, re-validated against the database ----------
// The token only carries the user id (sub) and token_version (tv). Role and status are read
// from the database on every request, so role changes and deactivation apply immediately.
// Incrementing users.token_version (logout, password reset, role/status change) revokes all
// of that user's sessions.
export function parseCookies(header=''){
  const out={}; for(const part of String(header).split(';')){ const i=part.indexOf('='); if(i<1)continue; const k=part.slice(0,i).trim(); try{ out[k]=decodeURIComponent(part.slice(i+1).trim()); }catch{ out[k]=part.slice(i+1).trim(); } }
  return out;
}
function cookieString(value,maxAgeSeconds){
  return [`${config.cookieName}=${encodeURIComponent(value)}`,'Path=/api','HttpOnly','SameSite=Strict',`Max-Age=${maxAgeSeconds}`,...(config.cookieSecure?['Secure']:[])].join('; ');
}
export const tokenVersion = user => String(user?.token_version || '0');
export function startSession(res,user){
  const token=jwt.sign({ sub:user.id, tv:tokenVersion(user) },SECRET,{ algorithm:'HS256', expiresIn:`${config.sessionHours}h` });
  res.setHeader('Set-Cookie',cookieString(token,Math.round(config.sessionHours*3600)));
}
export function clearSession(res){ res.setHeader('Set-Cookie',cookieString('',0)); }
export async function revokeSessions(userId){
  const u=await get('users',userId); if(!u) return;
  await update('users',u.id,{ token_version:String(Number(tokenVersion(u))+1) });
}
const deny=(res,status,code,error)=>{ clearSession(res); return res.status(status).json({ error, code }); };
export const auth = wrap(async (req,res,next)=>{
  // Every module router is mounted on /api and calls auth, so one request can pass through it up
  // to 10 times. The session is checked against the database once per request, not once per router.
  // req.user is only ever set below, after a successful check.
  if(req.user) return next();
  const token=parseCookies(req.headers.cookie)[config.cookieName];
  if(!token) return res.status(401).json({ error:'Please log in.', code:'auth_required' });
  let payload;
  try{ payload=jwt.verify(token,SECRET,{ algorithms:['HS256'] }); }
  catch(e){ return deny(res,401,'session_expired','Your session has expired. Please log in again.'); }
  const user=payload?.sub ? await get('users',String(payload.sub)) : null;
  if(!user || tokenVersion(user)!==String(payload.tv)) return deny(res,401,'session_expired','Your session has ended. Please log in again.');
  if(user.status!=='active') return deny(res,401,'account_inactive','Your account is not active. Please contact an admin.');
  req.user=publicUser(user);
  next();
});
// Role gate. A refused attempt at a staff/admin-only action is written to the audit log.
export const roles=(...allowed)=>(req,res,next)=>{
  if(allowed.includes(req.user?.role)) return next();
  if(allowed.every(r=>STAFF.includes(r))) audit(req.user?.id,'authorization_denied','api',req.method+' '+req.originalUrl.split('?')[0],{ role:req.user?.role, required:allowed.join('|') });
  return res.status(403).json({error:'You do not have permission to do this.',code:'forbidden'});
};

// CSRF defence for cookie auth: state-changing requests must carry a custom header, which a
// cross-site form or image cannot send (and cross-origin fetch would need a CORS preflight).
export const CSRF_HEADER='x-requested-with', CSRF_VALUE='CareConnect';
export function csrfGuard(req,res,next){
  if(['GET','HEAD','OPTIONS'].includes(req.method)) return next();
  if(req.headers[CSRF_HEADER]!==CSRF_VALUE) return res.status(403).json({ error:'Request blocked (missing CSRF header).', code:'csrf' });
  next();
}

// Small in-memory rate limiter (no extra dependency). Per server process; good enough for a
// single-instance deployment. Use a shared store (e.g. Redis) if the API is scaled out.
export function limiter({ windowMs, max }){
  const hits=new Map();
  const entry=key=>{ const now=Date.now(); let e=hits.get(key); if(!e||e.reset<=now){ e={ count:0, reset:now+windowMs }; hits.set(key,e); } return e; };
  setInterval(()=>{ const now=Date.now(); for(const [k,e] of hits) if(e.reset<=now) hits.delete(k); },windowMs).unref();
  return {
    blocked:key=>{ const e=entry(key); return e.count>=max ? Math.ceil((e.reset-Date.now())/1000) : 0; },
    hit:key=>{ entry(key).count++; },
    reset:key=>{ hits.delete(key); },
  };
}
export function rateLimit(opts,keyFn=req=>req.ip){
  const l=limiter(opts);
  return (req,res,next)=>{ const key=keyFn(req); const wait=l.blocked(key); if(wait){ res.setHeader('Retry-After',String(wait)); return res.status(429).json({ error:'Too many attempts. Please wait and try again.', code:'rate_limited' }); } l.hit(key); next(); };
}

// ---------- Input helpers ----------
export const requireFields=(body,fields)=>{ const missing=fields.filter(f=>body?.[f]===undefined||body?.[f]===null||String(body[f]).trim()===''); return missing.length?`Missing required field(s): ${missing.join(', ')}`:null; };
// Whitelist: copy only the named fields from a request body (prevents mass assignment of
// owner/foreign-key columns such as user_id or elderly_id).
export const pick=(body,fields)=>Object.fromEntries(fields.filter(f=>body?.[f]!==undefined).map(f=>[f,body[f]]));
export const validatePassword=p=>{ const s=String(p??''); if(s.length<8) return 'Password must be at least 8 characters'; if(s.length>200) return 'Password is too long'; return null; };
export const validEmail=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e||'')) && String(e).length<=254;

// ---------- Audit + notifications ----------
// Audit log: actor, action, affected record, timestamp (created_at) and non-sensitive details.
// Object details are stored as JSON with secret-looking fields removed; never pass passwords,
// tokens, reset codes or keys. audit_logs is append-only (migration 002).
const SENSITIVE=/pass|token|secret|code|key|hash/i;
const scrub=d=>typeof d==='object'&&d!==null?JSON.stringify(Object.fromEntries(Object.entries(d).filter(([k])=>!SENSITIVE.test(k)))):String(d??'');
export async function audit(userId,action,entityType,entityId,details){ try{ await insert('audit_logs',{user_id:userId||'',action,entity_type:entityType,entity_id:entityId||'',details:scrub(details).slice(0,2000)}); }catch(e){ console.error('audit write failed:',e.message); } }
export async function notifyUsers(userIds,type,title,message,refType='',refId=''){
  // Independent rows for different users: written in parallel (one round trip instead of one per user).
  await Promise.all([...new Set(userIds.filter(Boolean))].map(id=>insert('notifications',{user_id:id,type,title,message,channel:'in-app',status:'unread',ref_type:refType,ref_id:refId})));
}
export async function notifyRoles(roleList,type,title,message,refType='',refId=''){
  const users=await all('users'); await notifyUsers(users.filter(u=>roleList.includes(u.role)&&u.status==='active').map(u=>u.id),type,title,message,refType,refId);
}

// ---------- Resource-ownership authorization ----------
export const caregiverOf=user=>user?.role==='caregiver'?one('caregivers',{user_id:user.id}):null;

// Elderly profile ids this user may see. null = every profile (coordinator/admin).
//  elderly   -> their own profile
//  family    -> profiles they are explicitly linked to (family_members.user_id)
//  caregiver -> profiles of their assigned (non-cancelled) tasks and assigned transport trips
export async function elderlyContext(user){
  if(isStaff(user)) return null;
  if(user.role==='elderly'){ const p=await one('elderly_profiles',{user_id:user.id}); return p?[p.id]:[]; }
  if(user.role==='family'){ const links=await all('family_members',{user_id:user.id}); return [...new Set(links.map(x=>x.elderly_id))]; }
  if(user.role==='caregiver'){
    const cg=await caregiverOf(user); if(!cg) return [];
    const tasks=(await all('caregiver_tasks',{caregiver_id:cg.id})).filter(t=>t.status!=='Cancelled');
    const trips=(await all('transport_requests',{assigned_caregiver_id:cg.id})).filter(t=>t.status!=='Cancelled');
    return [...new Set([...tasks,...trips].map(x=>x.elderly_id))];
  }
  return [];
}
// mode 'read'   : view records (caregivers included for their assigned elderly)
// mode 'manage' : create/change care records (elderly self, linked family, coordinator, admin)
export async function canAccessElderly(user,elderlyId,mode='read'){
  if(!elderlyId) return false;
  if(isStaff(user)) return true;
  if(user.role==='caregiver'&&mode!=='read') return false;
  const ids=await elderlyContext(user); return ids.includes(String(elderlyId));
}
export const canManageElderly=(user,elderlyId)=>canAccessElderly(user,elderlyId,'manage');
export const scopeRows=async(user,rows,key='elderly_id')=>{ const ids=await elderlyContext(user); return ids?rows.filter(x=>ids.includes(x[key])):rows; };
// Same result as scopeRows(user, await all(table), key), but non-staff users only download the
// rows for their own elderly profiles instead of the whole table.
export const scopedAll=async(user,table,key='elderly_id')=>{ const ids=await elderlyContext(user); return ids?allIn(table,key,ids):all(table); };
export async function familyUserIds(elderlyId){ const links=await all('family_members',{elderly_id:elderlyId}); return links.map(x=>x.user_id).filter(Boolean); }
export async function elderlyUserId(elderlyId){ const p=await one('elderly_profiles',{id:elderlyId}); return p?.user_id; }
export async function assignedCaregiverUserIds(elderlyId){
  const tasks=(await all('caregiver_tasks',{elderly_id:elderlyId})).filter(t=>!['Cancelled','Completed'].includes(t.status));
  const ids=[]; for(const cgId of new Set(tasks.map(t=>t.caregiver_id))){ const cg=await get('caregivers',cgId); if(cg) ids.push(cg.user_id); }
  return ids;
}
