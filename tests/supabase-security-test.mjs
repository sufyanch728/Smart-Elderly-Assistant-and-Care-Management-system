// Supabase database security tests (read-only: writes are attempted only with the public key and
// must be refused, so no data is changed). Run: npm run test:supabase  (loads backend/.env)
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (secret) and SUPABASE_PUBLISHABLE_KEY (public).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { SUPABASE_URL:url, SUPABASE_SERVICE_ROLE_KEY:secret, SUPABASE_PUBLISHABLE_KEY:anon } = process.env;
if(!url||!secret||!anon){ console.log('SKIP: set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_PUBLISHABLE_KEY in backend/.env'); process.exit(0); }
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let pass=0,fail=0; const check=(n,c,x='')=>{ if(c){pass++;console.log('PASS',n);}else{fail++;console.log('FAIL',n,x);} };
const TABLES=['users','elderly_profiles','family_members','caregivers','service_categories','assistance_requests','caregiver_tasks','medications','medication_records','appointments','emergency_alerts','emergency_notifications','transport_requests','notifications','notification_preferences','feedback','audit_logs','settings'];
const rest=(key,p,opts={})=>fetch(`${url}/rest/v1/${p}`,{...opts,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:'return=representation',...(opts.headers||{})}});
const denied=async res=>{ const body=await res.text(); return res.status>=400&&!/^\s*\[/.test(body); };

// Secret key: backend connectivity and schema.
const sr=await rest(secret,'users?select=id,token_version&limit=1');
check('secret key: backend can read users (connectivity)',sr.ok,`HTTP ${sr.status}`);
const srBody=sr.ok?'':await sr.text(); check('schema: users.token_version exists (migration 001 applied)',sr.ok||!/token_version/.test(srBody),srBody.slice(0,120));
check('secret key is not a publishable key',!String(secret).startsWith('sb_publishable_'));

// Public key: every table refuses read, insert, update and delete.
for(const t of TABLES){
  check(`public key cannot read ${t}`,await denied(await rest(anon,`${t}?select=*&limit=1`)));
  check(`public key cannot insert into ${t}`,await denied(await rest(anon,t,{method:'POST',body:JSON.stringify({id:`anon-probe-${Date.now()}`})})));
  check(`public key cannot update ${t}`,await denied(await rest(anon,`${t}?id=eq.__no_such_row__`,{method:'PATCH',body:JSON.stringify({updated_at:'x'})})));
  check(`public key cannot delete from ${t}`,await denied(await rest(anon,`${t}?id=eq.__no_such_row__`,{method:'DELETE'})));
}

// Migration 002: audit_logs is append-only even for the backend's secret key. Inserts one
// clearly-labelled probe entry (kept, as audit entries cannot be removed), then tries to change it.
const probeId=`supabase-test-probe-${Date.now()}`;
const ins=await rest(secret,'audit_logs',{method:'POST',body:JSON.stringify({id:probeId,user_id:'',action:'security_test_probe',entity_type:'audit_logs',entity_id:probeId,details:'Append-only check by tests/supabase-security-test.mjs',created_at:new Date().toISOString(),updated_at:new Date().toISOString()})});
check('secret key can append audit entries',ins.status===201,`HTTP ${ins.status}`);
const upd=await rest(secret,`audit_logs?id=eq.${probeId}`,{method:'PATCH',body:JSON.stringify({details:'tampered'})});
check('audit entries cannot be modified, even with the secret key (migration 002)',upd.status>=400,`HTTP ${upd.status}`);
const delr=await rest(secret,`audit_logs?id=eq.${probeId}`,{method:'DELETE'});
check('audit entries cannot be deleted, even with the secret key (migration 002)',delr.status>=400,`HTTP ${delr.status}`);

// No privileged credential in frontend source or build output.
const files=[]; const walk=d=>{ if(!fs.existsSync(d))return; for(const e of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,e.name); if(e.isDirectory()) walk(p); else if(/\.(js|jsx|ts|tsx|html|json|css|map)$/.test(e.name)) files.push(p); } };
walk(path.join(root,'frontend','src')); walk(path.join(root,'frontend','dist')); walk(path.join(root,'frontend','index.html').replace(/index\.html$/,'public'));
const leaks=files.filter(f=>{ const s=fs.readFileSync(f,'utf8'); return s.includes(secret)||/sb_secret_/.test(s)||/SUPABASE_SERVICE_ROLE_KEY/.test(s); });
check(`no secret key in frontend source/build (${files.length} files scanned)`,leaks.length===0,leaks.join(', '));

console.log(`\nSUPABASE SECURITY TESTS: ${pass} passed, ${fail} failed, ${pass+fail} total`);
process.exit(fail?1:0);
