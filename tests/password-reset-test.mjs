// Self-service email password-reset tests (run by tests/run-tests.mjs against a throwaway
// server with Resend intercepted by tests/mock-resend-preload.mjs).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const base = process.env.API_BASE;
const emailLog = process.env.TEST_EMAIL_LOG;
const dbFile = process.env.TEST_SQLITE_PATH;
const serverLogFile = process.env.TEST_SERVER_LOG;
const unconfiguredBase = process.env.UNCONFIGURED_API_BASE;

if (!base || !emailLog || !dbFile) {
  console.log('SKIP: run via npm test (needs isolated test server env)');
  process.exit(0);
}

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

function readEmails() {
  if (!fs.existsSync(emailLog)) return [];
  return fs.readFileSync(emailLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
}
function extractCode(email) {
  const m = String(email?.text || '').match(/reset code is: (\d{6})\b/);
  return m ? m[1] : '';
}
function client(ip) {
  return {
    cookie: '',
    ip,
    async call(path, method = 'GET', body) {
      const res = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CareConnect',
          ...(this.ip ? { 'X-Forwarded-For': this.ip } : {}),
          ...(this.cookie ? { Cookie: this.cookie } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const sc = res.headers.get('set-cookie');
      if (sc) this.cookie = sc.split(';')[0];
      let data = {};
      try { data = await res.json(); } catch {}
      return { status: res.status, data };
    },
  };
}

const seenCodes = [];
const db = new DatabaseSync(dbFile);
const anon = client();
const admin = client();
check('admin login', (await admin.call('/api/auth/login', 'POST', { email: 'admin@demo.local', password: 'admin123' })).status === 200);

// 1. Unconfigured email service does not report fake success.
if (unconfiguredBase) {
  const r = await fetch(unconfiguredBase + '/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CareConnect' },
    body: JSON.stringify({ email: 'elderly@demo.local' }),
  });
  check('unconfigured email service returns 503 (no fake success)', r.status === 503);
}

// Helper to register & sign in a fresh elderly user.
async function mkUser(email, password = 'password123', name = 'Reset Tester') {
  const reg = await anon.call('/api/auth/register', 'POST', { name, email, password, role: 'elderly' });
  const c = client();
  const login = await c.call('/api/auth/login', 'POST', { email, password });
  return { id: reg.data.user?.id, email, password, client: c, loggedIn: login.status === 200 };
}

// 2. Registered user receives reset email; no code in response; no admin notification.
const u1 = await mkUser('reset-u1@test.local');
const beforeNotifs = (await admin.call('/api/notifications')).data.notifications || [];
const beforeEmails = readEmails().length;
const req1 = await anon.call('/api/auth/forgot-password', 'POST', { email: u1.email });
const afterEmails = readEmails();
const sent1 = afterEmails[afterEmails.length - 1];
const code1 = extractCode(sent1);
if (code1) seenCodes.push(code1);
const afterNotifs = (await admin.call('/api/notifications')).data.notifications || [];

check('forgot-password returns 200 generic message', req1.status === 200 && /10 minutes/.test(req1.data.message || ''));
check('API response does not contain reset code', !!code1 && !JSON.stringify(req1.data).includes(code1));
check('email sent to registered user via Resend', afterEmails.length === beforeEmails + 1 && sent1?.to?.includes(u1.email));
check('email includes HTML + text + 10 minute expiry', !!sent1?.html && /10 minutes/.test(sent1.html) && /10 minutes/.test(sent1.text));
check('email sender uses configured verified address', String(sent1?.from || '').includes('Smart Elderly Care'));
check('reset code is a 6-digit number', /^\d{6}$/.test(code1));
check('code shown in email subject for instant visibility', String(sent1?.subject || '').startsWith(code1));
check('normal reset request creates no admin notification', afterNotifs.length === beforeNotifs.length && !afterNotifs.some(n => n.type === 'password_reset'));

// Verify token expiration is ~10 minutes (not 1 hour) and code is hashed (not plaintext).
const row1 = db.prepare('SELECT reset_token FROM users WHERE id=?').get(u1.id);
const [hash1, exp1, tries1] = String(row1?.reset_token || '').split('|');
const ttlMs = Number(exp1) - Date.now();
check('reset_token stores bcrypt hash, never plaintext code', hash1.startsWith('$2') && !row1.reset_token.includes(code1));
check('reset code expiry is ~10 minutes (not 1 hour)', ttlMs > 8 * 60 * 1000 && ttlMs <= 10.5 * 60 * 1000, `ttlMs=${ttlMs}`);
check('failed attempts counter starts at 0', tries1 === '0');

// 3. Unregistered email receives exact same generic response and sends no email.
const beforeUnreg = readEmails().length;
const reqUnreg = await anon.call('/api/auth/forgot-password', 'POST', { email: 'nobody@test.local' });
check('unregistered email returns exact generic response', reqUnreg.status === 200 && reqUnreg.data.message === req1.data.message);
check('unregistered email sends no email', readEmails().length === beforeUnreg);

// 4. Invalid email format rejected.
check('invalid email syntax rejected with 400', (await anon.call('/api/auth/forgot-password', 'POST', { email: 'not-an-email' })).status === 400);

// 5. Incorrect code rejected; valid code works; old password fails; new password works; session revoked; cannot reuse.
check('wrong reset code rejected', (await anon.call('/api/auth/reset-password', 'POST', { email: u1.email, reset_code: 'WRONG123', password: 'newpassword123' })).status === 400);
const resetOk = await anon.call('/api/auth/reset-password', 'POST', { email: u1.email, reset_code: `  ${code1.toLowerCase()}  `, password: 'newpassword123' });
check('valid reset code resets password (case-insensitive trim)', resetOk.status === 200);
check('existing session invalidated after reset', (await u1.client.call('/api/auth/me')).status === 401);
check('old password fails after reset', (await client().call('/api/auth/login', 'POST', { email: u1.email, password: u1.password })).status === 401);
check('new password works after reset', (await client().call('/api/auth/login', 'POST', { email: u1.email, password: 'newpassword123' })).status === 200);
check('used code cannot be reused', (await anon.call('/api/auth/reset-password', 'POST', { email: u1.email, reset_code: code1, password: 'anotherpassword1' })).status === 400);

// 6. Expired code is rejected and cleared.
const u2 = await mkUser('reset-u2@test.local');
await anon.call('/api/auth/forgot-password', 'POST', { email: u2.email });
const code2 = extractCode(readEmails().at(-1));
if (code2) seenCodes.push(code2);
const row2 = db.prepare('SELECT reset_token FROM users WHERE id=?').get(u2.id);
const [hash2] = String(row2.reset_token).split('|');
db.prepare('UPDATE users SET reset_token=? WHERE id=?').run(`${hash2}|${Date.now() - 1000}|0`, u2.id);
check('expired reset code rejected', (await anon.call('/api/auth/reset-password', 'POST', { email: u2.email, reset_code: code2, password: 'newpassword123' })).status === 400);
const row2After = db.prepare('SELECT reset_token FROM users WHERE id=?').get(u2.id);
check('expired reset token cleared', !row2After.reset_token);

// 7. Five failed attempts invalidate the code even if the right code is tried on attempt 6.
const u3 = await mkUser('reset-u3@test.local');
await anon.call('/api/auth/forgot-password', 'POST', { email: u3.email });
const code3 = extractCode(readEmails().at(-1));
if (code3) seenCodes.push(code3);
let all400 = true;
for (let i = 0; i < 5; i++) {
  const res = await anon.call('/api/auth/reset-password', 'POST', { email: u3.email, reset_code: `BAD0000${i}`, password: 'newpassword123' });
  if (res.status !== 400) all400 = false;
}
check('five failed attempts each return 400', all400);
check('correct code rejected after 5 failed attempts', (await anon.call('/api/auth/reset-password', 'POST', { email: u3.email, reset_code: code3, password: 'newpassword123' })).status === 400);

// 8. Email delivery failure handled safely without leaving active undelivered code.
const uFail = await mkUser('fail-delivery@test.local');
const failRes = await anon.call('/api/auth/forgot-password', 'POST', { email: uFail.email });
const failCode = extractCode(readEmails().at(-1));
if (failCode) seenCodes.push(failCode);
const rowFail = db.prepare('SELECT reset_token FROM users WHERE id=?').get(uFail.id);
check('email delivery failure returns 502 (does not report success)', failRes.status === 502);
check('undelivered reset code is not left active', !rowFail.reset_token);
check('failure response does not expose reset code', !JSON.stringify(failRes.data).includes(failCode || '___'));

// 9. Per-email rate limiting prevents repeated reset spamming.
const uRate = await mkUser('reset-rate@test.local');
const r1 = await anon.call('/api/auth/forgot-password', 'POST', { email: uRate.email });
const r2 = await anon.call('/api/auth/forgot-password', 'POST', { email: uRate.email });
const r3 = await anon.call('/api/auth/forgot-password', 'POST', { email: uRate.email });
const r4 = await anon.call('/api/auth/forgot-password', 'POST', { email: uRate.email });
check('per-email rate limit blocks 4th request with 429', r1.status === 200 && r2.status === 200 && r3.status === 200 && r4.status === 429, `${r1.status},${r2.status},${r3.status},${r4.status}`);

// 10. Admin emergency fallback endpoint still works.
const fallback = await admin.call(`/api/auth/users/${uRate.id}/reset-code`, 'POST');
const fbCode = fallback.data?.reset_code;
if (fbCode) seenCodes.push(fbCode);
check('admin emergency fallback issues 6-digit code', fallback.status === 200 && /^\d{6}$/.test(fbCode || ''));
check('admin emergency fallback code resets password', (await anon.call('/api/auth/reset-password', 'POST', { email: uRate.email, reset_code: fbCode, password: 'fallbackpass1' })).status === 200);

// 10b. Multiple users reset independently; each email goes to the requesting user's own address.
// Each "person" uses their own client IP (the server trusts X-Forwarded-For in this test server),
// so the per-IP limit on reset requests (10/hour) reflects separate people, as in real use.
const anonA = client('203.0.113.10'), anonB = client('203.0.113.11'), anonC = client('203.0.113.12'), anonD = client('203.0.113.13');
const userA = await mkUser('multi-a@test.local', 'password123', 'User A');
const userB = await mkUser('multi-b@test.local', 'password123', 'User B');
const userC = await mkUser('Multi-C@Test.local', 'password123', 'User C'); // mixed case at registration
const beforeMulti = readEmails().length;
const [reqA, reqB] = await Promise.all([
  anonA.call('/api/auth/forgot-password', 'POST', { email: userA.email }),
  anonB.call('/api/auth/forgot-password', 'POST', { email: userB.email }),
]);
const reqC = await anonC.call('/api/auth/forgot-password', 'POST', { email: '  MULTI-c@test.LOCAL ' });
const multiEmails = readEmails().slice(beforeMulti);
const mailA = multiEmails.find(e => e.to?.includes('multi-a@test.local'));
const mailB = multiEmails.find(e => e.to?.includes('multi-b@test.local'));
const mailC = multiEmails.find(e => e.to?.includes('multi-c@test.local'));
const codeA = extractCode(mailA), codeB = extractCode(mailB), codeC = extractCode(mailC);
[codeA, codeB, codeC].filter(Boolean).forEach(c => seenCodes.push(c));
check('A and B requests both succeed', reqA.status === 200 && reqB.status === 200 && reqC.status === 200);
check('three separate emails, one per user, no shared recipient', multiEmails.length === 3 && multiEmails.every(e => Array.isArray(e.to) && e.to.length === 1));
check('A email delivered only to A', !!mailA && mailA.to.length === 1 && mailA.to[0] === 'multi-a@test.local');
check('B email delivered only to B', !!mailB && mailB.to.length === 1 && mailB.to[0] === 'multi-b@test.local');
check('email lookup is case-insensitive (C receives own email)', !!mailC);
check('each user gets a unique code', codeA && codeB && codeC && new Set([codeA, codeB, codeC]).size === 3);
check("A's code cannot reset B's password", (await anonA.call('/api/auth/reset-password', 'POST', { email: userB.email, reset_code: codeA, password: 'hijacked12345' })).status === 400);
check('B still cannot log in with the attacker password', (await client().call('/api/auth/login', 'POST', { email: userB.email, password: 'hijacked12345' })).status === 401);
const resetA = await anonA.call('/api/auth/reset-password', 'POST', { email: userA.email, reset_code: `${codeA.slice(0, 3)} ${codeA.slice(3)}`, password: 'userAnewpass1' });
check('A resets with own code (pasted with space)', resetA.status === 200, JSON.stringify(resetA.data));
check('A logs in with new password', (await client().call('/api/auth/login', 'POST', { email: userA.email, password: 'userAnewpass1' })).status === 200);
check("A's reset did not change B's password", (await client().call('/api/auth/login', 'POST', { email: userB.email, password: 'password123' })).status === 200);
const resetB = await anonA.call('/api/auth/reset-password', 'POST', { email: userB.email, reset_code: `${codeB.slice(0, 3)}-${codeB.slice(3)}`, password: 'userBnewpass1' });
check('B resets with own code (pasted with dash)', resetB.status === 200, JSON.stringify(resetB.data));
check('B logs in with new password', (await client().call('/api/auth/login', 'POST', { email: userB.email, password: 'userBnewpass1' })).status === 200);
check("A's used code cannot be reused", (await anonA.call('/api/auth/reset-password', 'POST', { email: userA.email, reset_code: codeA, password: 'again1234567' })).status === 400);
check("B's used code cannot be reused", (await anonA.call('/api/auth/reset-password', 'POST', { email: userB.email, reset_code: codeB, password: 'again1234567' })).status === 400);
check('C resets with own code', (await anonA.call('/api/auth/reset-password', 'POST', { email: 'multi-c@test.local', reset_code: codeC, password: 'userCnewpass1' })).status === 200);

// 10b2. Caregiver awaiting admin approval still gets a self-service reset email (no admin step).
const cgEmail = 'pending-caregiver@test.local';
const cgReg = await anon.call('/api/auth/register', 'POST', { name: 'Pending Carer', email: cgEmail, password: 'password123', role: 'caregiver' });
const anonCg = client('203.0.113.20');
const beforeCg = readEmails().length;
const cgReq = await anonCg.call('/api/auth/forgot-password', 'POST', { email: cgEmail });
const cgMail = readEmails().slice(beforeCg).find(e => e.to?.includes(cgEmail));
const cgCode = extractCode(cgMail); if (cgCode) seenCodes.push(cgCode);
check('pending caregiver registered as pending_approval', cgReg.data?.user?.status === 'pending_approval');
check('pending caregiver receives own reset email', cgReq.status === 200 && !!cgMail && cgMail.to.length === 1);
check('pending caregiver resets password with emailed code', (await anonCg.call('/api/auth/reset-password', 'POST', { email: cgEmail, reset_code: cgCode, password: 'carerNewpass1' })).status === 200);
check('pending caregiver login still requires admin approval', (await client().call('/api/auth/login', 'POST', { email: cgEmail, password: 'carerNewpass1' })).status === 403);
const reqNotif = ((await admin.call('/api/notifications')).data.notifications || []).some(n => n.type === 'password_reset');
check('no admin notification for self-service resets', !reqNotif);

// 10c. Requesting a new code invalidates the previous one for that user.
const userD = await mkUser('multi-d@test.local');
await anonD.call('/api/auth/forgot-password', 'POST', { email: userD.email });
const oldD = extractCode(readEmails().at(-1));
await anonD.call('/api/auth/forgot-password', 'POST', { email: userD.email });
const newD = extractCode(readEmails().at(-1));
[oldD, newD].filter(Boolean).forEach(c => seenCodes.push(c));
check('older code is rejected after a newer one is issued', (await anonA.call('/api/auth/reset-password', 'POST', { email: userD.email, reset_code: oldD, password: 'userDnewpass1' })).status === 400);
check('newest code works', (await anonA.call('/api/auth/reset-password', 'POST', { email: userD.email, reset_code: newD, password: 'userDnewpass1' })).status === 200);

// 11. No reset code appears in audit logs or server stdout/stderr logs.
const auditDump = JSON.stringify((await admin.call('/api/audit-logs?page_size=100')).data);
const serverLogs = serverLogFile && fs.existsSync(serverLogFile) ? fs.readFileSync(serverLogFile, 'utf8') : '';
check('audit logs never contain any reset code', seenCodes.length > 0 && seenCodes.every(c => !auditDump.includes(c)));
check('server logs never contain any reset code', seenCodes.every(c => !serverLogs.includes(c)));

db.close();
console.log(`\nPASSWORD RESET TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
