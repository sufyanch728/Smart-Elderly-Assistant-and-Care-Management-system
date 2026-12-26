import { Router } from 'express';
import { get, one, update } from '../db.js';
import { auth,avatarFields,canAccessElderly,elderlyContext,isStaff,publicUser,rateLimit,wrap,audit } from '../shared.js';
import { logger } from '../logger.js';
import { AVATAR_MAX_BYTES,avatarContentType,deleteAvatar,detectImageType,readAvatar,saveAvatar } from '../avatarStore.js';
const r=Router();

// Change/remove: the user themselves, or a coordinator/admin for an elderly user. Nobody else.
const canEditAvatar=(viewer,target)=>viewer.id===target.id||(isStaff(viewer)&&target.role==='elderly');

// View: only people who can already see this person in the app (same rules as the rest of the API).
//  - self and coordinators/admins: everyone
//  - elderly person: whoever can access their elderly profile (canAccessElderly: linked family,
//    assigned caregivers)
//  - family / caregiver: people who share an elderly profile with them (the elderly person, other
//    linked family, assigned caregivers), matching what /api/contacts and assignments show
//  - coordinator/admin accounts: staff only
async function canViewAvatar(viewer,target){
  if(viewer.id===target.id||isStaff(viewer)) return true;
  if(target.role==='elderly'){ const p=await one('elderly_profiles',{user_id:target.id}); return !!p&&canAccessElderly(viewer,p.id); }
  if(!['family','caregiver'].includes(target.role)) return false;
  const [mine,theirs]=await Promise.all([elderlyContext(viewer),elderlyContext(target)]);
  return (theirs||[]).some(id=>(mine||[]).includes(id));
}

// Body: { image: "<base64>" } or a data URL. The declared type is ignored; the bytes decide.
const MAX_BASE64=Math.ceil(AVATAR_MAX_BYTES/3)*4;
function decodeImage(body){
  let s=body?.image;
  if(typeof s!=='string'||!s.trim()) return { status:400, code:'image_required', error:'Choose a picture to upload.' };
  s=s.trim().replace(/^data:[\w.+/-]*;base64,/,'');
  if(s.length>MAX_BASE64) return { status:413, code:'image_too_large', error:'The picture is too large. The limit is 500 KB.' };
  if(s.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return { status:400, code:'image_invalid', error:'The picture could not be read.' };
  const buf=Buffer.from(s,'base64');
  if(buf.length>AVATAR_MAX_BYTES) return { status:413, code:'image_too_large', error:'The picture is too large. The limit is 500 KB.' };
  const ext=detectImageType(buf);
  if(!ext) return { status:415, code:'image_type', error:'Only JPG, PNG or WebP pictures are allowed.' };
  return { buf, ext };
}

async function target(req,res){
  const t=await get('users',String(req.params.id));
  if(!t) res.status(404).json({ error:'User not found' });
  return t;
}
async function denyEdit(req,res,t,action){
  await audit(req.user.id,'authorization_denied','users',t.id,{ action, role:req.user.role, target_role:t.role });
  return res.status(403).json({ error:'You can only change your own profile picture.', code:'forbidden' });
}
// Storage bucket or database column missing/unavailable (e.g. migration 008 or the "avatars"
// bucket not set up yet): log the real reason for the admin, show the user a clear message.
function notReady(res,event,e){
  logger.error(event,{ error:e?.message });
  return res.status(503).json({ error:'Profile pictures are not available right now. The server storage is not set up yet. Please try again later or contact an administrator.', code:'avatar_unavailable' });
}
// Uploads and removals: 30 per user per 15 minutes (failed attempts count too).
const avatarLimit=rateLimit({ windowMs:15*60*1000, max:30 },req=>`avatar:${req.user.id}`);

r.get('/users/:id/avatar',auth,wrap(async(req,res)=>{
  const t=await target(req,res); if(!t) return;
  if(!await canViewAvatar(req.user,t)) return res.status(403).json({ error:'You do not have permission to view this picture.', code:'forbidden' });
  // Unchanged picture: answer 304 before downloading the file from storage (access was checked above).
  const etag=t.avatar_path?`"${avatarFields(t).avatar_version}"`:'';
  if(etag&&req.headers['if-none-match']){
    res.set({ 'Cache-Control':'private, no-cache', 'ETag':etag });
    if(req.fresh) return res.status(304).end();
    res.removeHeader('ETag'); res.set('Cache-Control','no-store');
  }
  const buf=t.avatar_path?await readAvatar(t.avatar_path):null;
  if(!buf) return res.status(404).json({ error:'No profile picture', code:'no_avatar' });
  // Private and revalidated on every use (ETag), so a shared browser never shows a cached
  // picture to an account that is not allowed to see it.
  res.set({ 'Content-Type':avatarContentType(t.avatar_path), 'Cache-Control':'private, no-cache', 'ETag':etag, 'Content-Security-Policy':"default-src 'none'; sandbox", 'Content-Disposition':'inline' });
  res.send(buf);
}));

r.put('/users/:id/avatar',auth,avatarLimit,wrap(async(req,res)=>{
  const t=await target(req,res); if(!t) return;
  if(!canEditAvatar(req.user,t)) return denyEdit(req,res,t,'avatar_update');
  const img=decodeImage(req.body); if(img.error) return res.status(img.status).json({ error:img.error, code:img.code });
  let newPath, u;
  try{ newPath=await saveAvatar(t.id,img.buf,img.ext); }
  catch(e){ return notReady(res,'avatar_storage_failed',e); }
  try{ u=await update('users',t.id,{ avatar_path:newPath }); }
  catch(e){ await deleteAvatar(newPath); return notReady(res,'avatar_db_failed',e); }
  if(t.avatar_path&&t.avatar_path!==newPath) await deleteAvatar(t.avatar_path);
  await audit(req.user.id,t.avatar_path?'avatar_change':'avatar_upload','users',t.id,{ self:req.user.id===t.id, type:img.ext, bytes:img.buf.length });
  res.json({ user:publicUser(u), message:'Profile picture saved.' });
}));

r.delete('/users/:id/avatar',auth,avatarLimit,wrap(async(req,res)=>{
  const t=await target(req,res); if(!t) return;
  if(!canEditAvatar(req.user,t)) return denyEdit(req,res,t,'avatar_remove');
  if(!t.avatar_path) return res.json({ user:publicUser(t), message:'There is no profile picture to remove.' });
  let u; try{ u=await update('users',t.id,{ avatar_path:null }); }catch(e){ return notReady(res,'avatar_db_failed',e); }
  await deleteAvatar(t.avatar_path);
  await audit(req.user.id,'avatar_remove','users',t.id,{ self:req.user.id===t.id });
  res.json({ user:publicUser(u), message:'Profile picture removed.' });
}));
export default r;
