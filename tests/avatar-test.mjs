// Profile picture tests: upload / change / remove for all five roles, staff managing an elderly
// user's picture, blocked changes and views, file type / fake image / size checks, initials
// fallback data, old-file clean-up, audit and rate limiting. Needs a LOCAL SQLITE server with the
// demo seed (run via `npm test`, which starts a throwaway server).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
const base=process.env.API_BASE||'http://127.0.0.1:4000';
const avatarDir=process.env.TEST_SQLITE_PATH?`${process.env.TEST_SQLITE_PATH}-avatars`:null;
let pass=0,fail=0;
function check(name,cond,extra=''){ if(cond){pass++;console.log('PASS',name);}else{fail++;console.log('FAIL',name,typeof extra==='string'?extra:JSON.stringify(extra));} }
class Client{
  constructor(){ this.cookie=''; }
  async call(p,method='GET',body,headers={}){
    const res=await fetch(base+p,{method,headers:{'Content-Type':'application/json','X-Requested-With':'CareConnect',...(this.cookie?{Cookie:this.cookie}:{}),...headers},body:body?JSON.stringify(body):undefined});
    const set=res.headers.get('set-cookie'); if(set){ const v=set.split(';')[0]; this.cookie=v.endsWith('=')?'':v; }
    const text=await res.text(); let data; try{data=JSON.parse(text)}catch{data=text}
    return {status:res.status,data,text,headers:res.headers};
  }
  async raw(p,headers={}){ const res=await fetch(base+p,{headers:{...(this.cookie?{Cookie:this.cookie}:{}),...headers}}); return {status:res.status,headers:res.headers,buf:Buffer.from(await res.arrayBuffer())}; }
  async login(email,password){ const r=await this.call('/api/auth/login','POST',{email,password}); this.user=r.data.user; return r; }
  me(){ return this.call('/api/auth/me').then(r=>r.data.user); }
  // Conditional GET as a browser revalidating its cache sends it (fetch() would add Cache-Control: no-cache).
  revalidate(p,etag){ return new Promise((resolve,reject)=>{ const u=new URL(base+p); http.get(u,{headers:{'If-None-Match':etag,...(this.cookie?{Cookie:this.cookie}:{})}},res=>{ res.resume(); res.on('end',()=>resolve(res.statusCode)); }).on('error',reject); }); }
}

// ---------- Test images (built in memory, real file structures) ----------
const CRC=Array.from({length:256},(_,n)=>{ let c=n; for(let k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1; return c>>>0; });
const crc32=b=>{ let c=0xFFFFFFFF; for(const x of b) c=CRC[(c^x)&0xFF]^(c>>>8); return (c^0xFFFFFFFF)>>>0; };
function chunk(type,data){ const len=Buffer.alloc(4); len.writeUInt32BE(data.length); const td=Buffer.concat([Buffer.from(type,'latin1'),data]); const crc=Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len,td,crc]); }
function png(padding=0){
  const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(2,0); ihdr.writeUInt32BE(2,4); ihdr[8]=8; ihdr[9]=2;
  const pixels=Buffer.from([0,255,0,0,0,255,0,0,0,0,255,255,255,255]);
  return Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),chunk('IHDR',ihdr),...(padding?[chunk('tEXt',Buffer.alloc(padding,0x61))]:[]),chunk('IDAT',zlib.deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
const jpg=()=>Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0,0x00,0x10]),Buffer.from('JFIF\0','latin1'),Buffer.from([1,1,0,0,1,0,1,0,0]),Buffer.alloc(40,0x11),Buffer.from([0xFF,0xD9])]);
function webp(){ const data=Buffer.alloc(20,0x22); const ch=Buffer.alloc(8); ch.write('VP8L',0,'latin1'); ch.writeUInt32LE(data.length,4); const body=Buffer.concat([Buffer.from('WEBP','latin1'),ch,data]); const head=Buffer.alloc(8); head.write('RIFF',0,'latin1'); head.writeUInt32LE(body.length,4); return Buffer.concat([head,body]); }
const dataUrl=(buf,type='image/png')=>`data:${type};base64,${buf.toString('base64')}`;
const filesOf=id=>{ if(!avatarDir) return null; try{ return fs.readdirSync(path.join(avatarDir,id)); }catch{ return []; } };

const roles={ admin:['admin@demo.local','admin123'], coordinator:['coordinator@demo.local','coordinator123'], caregiver:['caregiver@demo.local','caregiver123'], family:['family@demo.local','family123'], elderly:['elderly@demo.local','elderly123'] };
const C={}; for(const [role,[email,pw]] of Object.entries(roles)){ C[role]=new Client(); const r=await C[role].login(email,pw); check(`${role} login`,r.status===200&&r.data.user?.role===role,r.data); }
const cg2=new Client(); await cg2.login('caregiver2@demo.local','caregiver123');
const anon=new Client();

// Start clean (the suite can be re-run against the same server).
for(const c of Object.values(C)) await c.call(`/api/users/${c.user.id}/avatar`,'DELETE');

// ---------- Initials fallback data (no picture) ----------
for(const [role,c] of Object.entries(C)){
  const me=await c.me();
  check(`${role}: no picture -> avatar_url and avatar_version are null (initials shown)`,me.avatar_url===null&&me.avatar_version===null,me);
  check(`${role}: never returns avatar_path`,!('avatar_path' in me));
}
const none=await C.elderly.call(`/api/users/${C.elderly.user.id}/avatar`);
check('viewing a missing picture -> 404 no_avatar',none.status===404&&none.data.code==='no_avatar',none.data);

// ---------- Upload, change, remove for all five roles ----------
const firstImage={ admin:[png(),'image/png','png'], coordinator:[jpg(),'image/jpeg','jpg'], caregiver:[webp(),'image/webp','webp'], family:[png(),'image/png','png'], elderly:[jpg(),'image/jpeg','jpg'] };
for(const [role,c] of Object.entries(C)){
  const id=c.user.id; const [img,type]=firstImage[role];
  const up=await c.call(`/api/users/${id}/avatar`,'PUT',{image:dataUrl(img,type)});
  check(`${role} uploads own picture`,up.status===200&&typeof up.data.user?.avatar_url==='string'&&!!up.data.user.avatar_version,up.data);
  check(`${role} upload response has no avatar_path`,!up.text.includes('avatar_path'));
  check(`${role} avatar_url is an API path with the version (no storage/bucket URL)`,up.data.user?.avatar_url===`/api/users/${id}/avatar?v=${up.data.user?.avatar_version}`,up.data.user?.avatar_url);
  const me=await c.me();
  check(`${role} /me shows the new picture immediately`,me.avatar_url===up.data.user?.avatar_url);
  const got=await c.raw(me.avatar_url);
  check(`${role} can view own picture (same bytes, correct type)`,got.status===200&&got.buf.equals(img)&&got.headers.get('content-type')===type,got.status);
  check(`${role} picture is privately cached and revalidated`,/private/.test(got.headers.get('cache-control')||'')&&/no-cache/.test(got.headers.get('cache-control')||'')&&!!got.headers.get('etag'));
  if(avatarDir) check(`${role} one stored file after upload`,filesOf(id).length===1,filesOf(id));
  const firstFile=avatarDir?filesOf(id)[0]:null;

  const ch=await c.call(`/api/users/${id}/avatar`,'PUT',{image:webp().toString('base64')});
  check(`${role} changes own picture (new version)`,ch.status===200&&ch.data.user?.avatar_version&&ch.data.user.avatar_version!==up.data.user?.avatar_version,ch.data);
  if(avatarDir){ const f=filesOf(id); check(`${role} old file deleted after change (random new file name)`,f.length===1&&f[0]!==firstFile&&/^[0-9a-f-]{36}\.webp$/.test(f[0]),f); }
  const got2=await c.raw(ch.data.user.avatar_url);
  check(`${role} sees the changed picture`,got2.status===200&&got2.buf.equals(webp())&&got2.headers.get('content-type')==='image/webp');

  const rm=await c.call(`/api/users/${id}/avatar`,'DELETE');
  check(`${role} removes own picture`,rm.status===200&&rm.data.user?.avatar_url===null&&rm.data.user?.avatar_version===null,rm.data);
  if(avatarDir) check(`${role} file deleted after removal`,filesOf(id).length===0,filesOf(id));
  check(`${role} removed picture is no longer served`,(await c.raw(`/api/users/${id}/avatar`)).status===404);
}

// ---------- Staff manage an elderly user's picture ----------
const elderlyId=C.elderly.user.id;
const byCoord=await C.coordinator.call(`/api/users/${elderlyId}/avatar`,'PUT',{image:dataUrl(png())});
check('coordinator uploads an elderly user\'s picture',byCoord.status===200&&!!byCoord.data.user?.avatar_url,byCoord.data);
check('elderly user sees the picture set by the coordinator',(await C.elderly.me()).avatar_url===byCoord.data.user?.avatar_url);
const profiles=(await C.family.call('/api/profiles')).data.profiles||[];
const elderlyProfile=profiles.find(p=>p.user_id===elderlyId);
check('family profile list includes the elderly user\'s avatar_url (no avatar_path)',elderlyProfile?.user?.avatar_url===byCoord.data.user?.avatar_url&&!JSON.stringify(profiles).includes('avatar_path'),elderlyProfile?.user);
const byAdmin=await C.admin.call(`/api/users/${elderlyId}/avatar`,'PUT',{image:dataUrl(jpg(),'image/jpeg')});
check('admin changes an elderly user\'s picture',byAdmin.status===200&&byAdmin.data.user?.avatar_version!==byCoord.data.user?.avatar_version,byAdmin.data);
if(avatarDir) check('old elderly picture deleted after staff change',filesOf(elderlyId).length===1&&filesOf(elderlyId)[0].endsWith('.jpg'),filesOf(elderlyId));
const rmAdmin=await C.admin.call(`/api/users/${elderlyId}/avatar`,'DELETE');
check('admin removes an elderly user\'s picture',rmAdmin.status===200&&rmAdmin.data.user?.avatar_url===null);
const reup=await C.coordinator.call(`/api/users/${elderlyId}/avatar`,'PUT',{image:dataUrl(png())});
check('coordinator re-uploads elderly picture',reup.status===200);

// ---------- Nobody else can change another person's picture ----------
const familyId=C.family.user.id, adminId=C.admin.user.id, coordId=C.coordinator.user.id, cgId=C.caregiver.user.id;
const blockedChanges=[
  ['family','elderly (linked)',elderlyId],['caregiver','elderly (assigned)',elderlyId],['elderly','family (linked)',familyId],
  ['coordinator','admin',adminId],['coordinator','caregiver',cgId],['coordinator','family',familyId],['admin','coordinator',coordId],['admin','caregiver',cgId],['admin','family',familyId],
  ['family','admin',adminId],['caregiver','coordinator',coordId],
];
for(const [who,label,target] of blockedChanges){
  const put=await C[who].call(`/api/users/${target}/avatar`,'PUT',{image:dataUrl(png())});
  check(`${who} cannot change ${label}'s picture`,put.status===403,put);
  const delr=await C[who].call(`/api/users/${target}/avatar`,'DELETE');
  check(`${who} cannot remove ${label}'s picture`,delr.status===403,delr);
}
check('elderly picture unchanged after blocked attempts',(await C.elderly.me()).avatar_version===reup.data.user?.avatar_version);
check('logged-out upload -> 401',(await anon.call(`/api/users/${elderlyId}/avatar`,'PUT',{image:dataUrl(png())})).status===401);
check('logged-out view -> 401',(await anon.raw(`/api/users/${elderlyId}/avatar`)).status===401);
check('upload without CSRF header -> 403',(await C.elderly.call(`/api/users/${elderlyId}/avatar`,'PUT',{image:dataUrl(png())},{'X-Requested-With':''})).status===403);
check('unknown user -> 404',(await C.admin.call('/api/users/00000000-0000-0000-0000-000000000000/avatar','PUT',{image:dataUrl(png())})).status===404);
const denied=(await C.admin.call('/api/audit-logs?action=authorization_denied&page_size=100')).data.audit_logs||[];
check('blocked picture changes are audited',denied.some(a=>a.user_id===familyId&&/avatar_update/.test(a.details)),denied.length);

// ---------- Viewing: only people who can already see that person ----------
const elderlyUrl=reup.data.user.avatar_url;
check('family (linked) can view elderly picture',(await C.family.raw(elderlyUrl)).status===200);
check('coordinator can view elderly picture',(await C.coordinator.raw(elderlyUrl)).status===200);
check('admin can view elderly picture',(await C.admin.raw(elderlyUrl)).status===200);
for(const [label,c] of [['caregiver',C.caregiver],['caregiver2',cg2]]){
  const canSeeProfile=(await c.call(`/api/profiles/${elderlyProfile.id}`)).status===200;
  check(`${label}: picture access matches profile access (${canSeeProfile?'assigned':'not assigned'})`,(await c.raw(elderlyUrl)).status===(canSeeProfile?200:403));
}
await C.family.call(`/api/users/${familyId}/avatar`,'PUT',{image:dataUrl(png())});
await C.admin.call(`/api/users/${adminId}/avatar`,'PUT',{image:dataUrl(png())});
await C.coordinator.call(`/api/users/${coordId}/avatar`,'PUT',{image:dataUrl(png())});
check('elderly can view their linked family member\'s picture',(await C.elderly.raw(`/api/users/${familyId}/avatar`)).status===200);
check('elderly cannot view the admin\'s picture',(await C.elderly.raw(`/api/users/${adminId}/avatar`)).status===403);
check('family cannot view the coordinator\'s picture',(await C.family.raw(`/api/users/${coordId}/avatar`)).status===403);
check('caregiver cannot view the admin\'s picture',(await C.caregiver.raw(`/api/users/${adminId}/avatar`)).status===403);
check('unassigned caregiver2 cannot view the family member\'s picture',(await cg2.raw(`/api/users/${familyId}/avatar`)).status===403);
check('coordinator can view the admin\'s picture (staff)',(await C.coordinator.raw(`/api/users/${adminId}/avatar`)).status===200);
const etag=(await C.family.raw(elderlyUrl)).headers.get('etag');
check('unchanged picture revalidates with 304',(await C.family.revalidate(elderlyUrl,etag))===304);
check('304 still requires access',(await cg2.revalidate(elderlyUrl,etag))===((await cg2.call(`/api/profiles/${elderlyProfile.id}`)).status===200?304:403));

// ---------- File type, fake image and size checks ----------
const eUp=b=>C.elderly.call(`/api/users/${elderlyId}/avatar`,'PUT',b);
const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
let r=await eUp({image:dataUrl(svg,'image/svg+xml')}); check('SVG rejected',r.status===415&&r.data.code==='image_type',r.data);
r=await eUp({image:dataUrl(svg,'image/png')}); check('SVG disguised as PNG rejected',r.status===415,r.data);
r=await eUp({image:dataUrl(Buffer.from('GIF89a'+'\0'.repeat(40)),'image/gif')}); check('GIF rejected',r.status===415,r.data);
r=await eUp({image:dataUrl(Buffer.from('this is not an image, just text pretending to be a png file'),'image/png')}); check('fake image (text named PNG) rejected',r.status===415,r.data);
r=await eUp({image:dataUrl(Buffer.from('<html><body>hello</body></html>'.padEnd(60,' ')),'image/jpeg')}); check('HTML sent as JPEG rejected',r.status===415,r.data);
r=await eUp({image:dataUrl(png().subarray(0,40))}); check('truncated PNG (real header only) rejected',r.status===415,r.data);
r=await eUp({image:dataUrl(jpg().subarray(0,30),'image/jpeg')}); check('truncated JPEG rejected',r.status===415,r.data);
const big=png(520*1024); check('oversized test image is a valid PNG over 500 KB',big.length>500*1024);
r=await eUp({image:dataUrl(big)}); check('image over 500 KB rejected (413)',r.status===413&&r.data.code==='image_too_large',r.data);
const max=png(500*1024-200); check('test image just under 500 KB',max.length<=500*1024);
r=await eUp({image:dataUrl(max)}); check('valid image just under 500 KB fits the JSON limit and is accepted',r.status===200,r.data);
r=await eUp({image:'x'.repeat(1.2*1024*1024)}); check('body over the 1 MB JSON limit rejected',r.status===413);
r=await eUp({image:'not base64 !!'}); check('invalid base64 rejected',r.status===400,r.data);
r=await eUp({}); check('missing image rejected',r.status===400,r.data);
r=await eUp({image:12345}); check('non-string image rejected',r.status===400,r.data);
check('rejected uploads leave the last good picture in place',(await C.elderly.raw((await C.elderly.me()).avatar_url)).buf.equals(max));
if(avatarDir) check('rejected uploads store no files',filesOf(elderlyId).length===1,filesOf(elderlyId));

// ---------- Lists return the URL, never the path ----------
const users=await C.admin.call('/api/auth/users?page_size=100');
check('admin user list includes avatar_url/avatar_version',users.data.users.every(u=>'avatar_url' in u&&'avatar_version' in u)&&users.data.users.find(u=>u.id===adminId)?.avatar_url);
check('admin user list never returns avatar_path',!users.text.includes('avatar_path'));
const cgs=await C.coordinator.call('/api/caregivers');
check('caregiver list (staff) includes avatar fields and no avatar_path',cgs.data.caregivers.every(c=>!c.user||'avatar_url' in c.user)&&!cgs.text.includes('avatar_path'));
const det=await C.admin.call(`/api/auth/users/${elderlyId}`);
check('user detail never returns avatar_path',det.status===200&&!det.text.includes('avatar_path')&&!!det.data.user?.avatar_url);

// ---------- Audit log ----------
const logs=[]; for(const a of ['avatar_upload','avatar_change','avatar_remove']) logs.push(...((await C.admin.call('/api/audit-logs?action='+a+'&page_size=100')).data.audit_logs||[]));
check('uploads, changes and removals are audited',['avatar_upload','avatar_change','avatar_remove'].every(a=>logs.some(l=>l.action===a)),logs.map(l=>l.action).slice(0,20));
check('staff change of elderly picture audited with actor',logs.some(l=>l.action.startsWith('avatar_')&&l.user_id===C.admin.user.id&&l.entity_id===elderlyId));

// ---------- Rate limit ----------
let limited=null;
for(let i=0;i<40&&!limited;i++){ const x=await cg2.call(`/api/users/${cg2.user.id}/avatar`,'PUT',{image:'bad'}); if(x.status===429) limited=x; }
check('uploads are rate limited (429 + Retry-After)',limited&&Number(limited.headers.get('retry-after'))>0);

// Clean up pictures so other runs start from the initials state.
for(const c of [...Object.values(C)]) await c.call(`/api/users/${c.user.id}/avatar`,'DELETE');

console.log(`\nAvatar tests: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
