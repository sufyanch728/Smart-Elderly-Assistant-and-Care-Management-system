// Profile picture storage.
//  - Supabase mode: private Storage bucket "avatars", used only from this backend with the
//    service role key. The browser never gets the key or a bucket URL; pictures are served by
//    GET /api/users/:id/avatar after an access check.
//  - Local SQLite mode: files under backend/data/avatars (tests: next to SQLITE_PATH).
//    Never used in production: Vercel's file system is not permanent.
// The database stores only the object path "<user id>/<random uuid>.<ext>".
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { DB_MODE } from './db.js';
import { config } from './config.js';
import { logger } from './logger.js';

export const AVATAR_BUCKET='avatars';
export const AVATAR_MAX_BYTES=500*1024;
const TYPES={ jpg:'image/jpeg', png:'image/png', webp:'image/webp' };
const SAFE_PATH=/^[A-Za-z0-9_-]{1,64}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
export const isSafeAvatarPath=p=>SAFE_PATH.test(String(p||''));
export const avatarContentType=p=>TYPES[String(p).split('.').pop()]||'application/octet-stream';

// Detects the real image type from the file bytes (never the file name or the browser's type).
// Only JPG, PNG and WebP are accepted; SVG, GIF, HTML and anything else return null.
const PNG_SIG=Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]);
export function detectImageType(b){
  if(!Buffer.isBuffer(b)||b.length<24) return null;
  const ascii=(s,e)=>b.toString('latin1',s,e);
  if(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF){
    // A complete JPEG ends with the EOI marker FF D9 (a few padding bytes after it are allowed).
    for(let i=b.length-2;i>=Math.max(3,b.length-64);i--) if(b[i]===0xFF&&b[i+1]===0xD9) return 'jpg';
    return null;
  }
  if(b.subarray(0,8).equals(PNG_SIG)) return ascii(12,16)==='IHDR'&&ascii(b.length-8,b.length-4)==='IEND' ? 'png' : null;
  if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP') return /^VP8[ LX]$/.test(ascii(12,16))&&b.readUInt32LE(4)+8<=b.length ? 'webp' : null;
  return null;
}

const localDir=process.env.AVATAR_DIR||(process.env.SQLITE_PATH?`${process.env.SQLITE_PATH}-avatars`:path.join(path.dirname(fileURLToPath(import.meta.url)),'..','data','avatars'));
let client=null;
const bucket=()=>{ client??=createClient(config.supabaseUrl,config.supabaseServiceKey,{ auth:{ persistSession:false } }); return client.storage.from(AVATAR_BUCKET); };
const useSupabase=()=>DB_MODE==='supabase';
const localFile=p=>path.join(localDir,...p.split('/'));

export async function saveAvatar(userId,buf,ext){
  const p=`${userId}/${crypto.randomUUID()}.${ext}`;
  if(!isSafeAvatarPath(p)||!TYPES[ext]) throw new Error('Invalid avatar path');
  if(useSupabase()){
    const { error }=await bucket().upload(p,buf,{ contentType:TYPES[ext], upsert:false });
    if(error) throw new Error(`Avatar upload failed: ${error.message}`);
  } else {
    if(config.isProd||process.env.VERCEL) throw Object.assign(new Error('Profile picture storage needs Supabase in production.'),{ status:503 });
    await fs.mkdir(path.dirname(localFile(p)),{ recursive:true });
    await fs.writeFile(localFile(p),buf,{ flag:'wx' });
  }
  return p;
}
export async function readAvatar(p){
  if(!isSafeAvatarPath(p)) return null;
  try{
    if(useSupabase()){ const { data,error }=await bucket().download(p); if(error||!data) return null; return Buffer.from(await data.arrayBuffer()); }
    return await fs.readFile(localFile(p));
  }catch{ return null; }
}
// Best effort: a failed clean-up is logged and never fails the user's request.
export async function deleteAvatar(p){
  if(!isSafeAvatarPath(p)) return;
  try{
    if(useSupabase()){ const { error }=await bucket().remove([p]); if(error) throw new Error(error.message); }
    else await fs.rm(localFile(p),{ force:true });
  }catch(e){ logger.warn('avatar_delete_failed',{ error:e.message }); }
}
