// 3-step password reset tests: 1 email -> 2 verify code on the server -> 3 new password
// (the server checks the code again). Legacy mode runs against the mocked-Resend server;
// provider mode (Supabase-style OTP + single-use reset ticket) against the AUTH_MODE=local server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const base = process.env.API_BASE;
const emailLog = process.env.TEST_EMAIL_LOG;
const dbFile = process.env.TEST_SQLITE_PATH;
const localBase = process.env.LOCAL_API_BASE;
const otpLog = process.env.TEST_AUTH_OTP_LOG;
if (!base || !emailLog || !dbFile || !localBase || !otpLog) {
  console.log('SKIP: run via npm test (needs isolated test server env)');
  process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)); }
};
const uniq = Date.now().toString(36);
let ipSeq = 1;
function client(apiBase, ip) {
  return {
    cookie: '',
    async call(p, method = 'GET', body) {
      const res = await fetch(apiBase + p, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CareConnect', ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(this.cookie ? { Cookie: this.cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const sc = res.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
      let data = {}; try { data = await res.json(); } catch {}
      return { status: res.status, data };
    },
  };
}
const newIp = () => `10.99.${Math.floor(Math.random() * 200)}.${ipSeq++}`;
const legacy = () => client(base, newIp());
const emails = () => (fs.existsSync(emailLog) ? fs.readFileSync(emailLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const latestCode = (to) => { const m = [...emails()].reverse().find((e) => JSON.stringify(e.to || '').includes(to)); const c = String(m?.text || '').match(/reset code is: (\d{6})\b/); return c ? c[1] : ''; };
const db = new DatabaseSync(dbFile);
const row = (email) => db.prepare('SELECT * FROM users WHERE lower(email)=?').get(email.toLowerCase());
const wrongOf = (c) => String((Number(c) + 1) % 1000000).padStart(6, '0');

// ============================ Legacy mode (production) ============================
const email = `reset3-${uniq}@reset.test`;
let r = await legacy().call('/api/auth/register', 'POST', { name: 'Reset Three', email, password: 'OldPassword123', role: 'elderly' });
check('test user registered', r.status === 201, r.data);

// Step 1
const t0 = Date.now();
r = await legacy().call('/api/auth/forgot-password', 'POST', { email });
check('step 1: request reset code (200)', r.status === 200, r.data);
const code1 = latestCode(email);
check('step 1: a 6-digit code is emailed', /^\d{6}$/.test(code1));
check('step 1: response never contains the code', !JSON.stringify(r.data).includes(code1));
const [hash1, exp1, tries1] = String(row(email)?.reset_token || '').split('|');
check('step 1: code stored only as a bcrypt hash', /^\$2[aby]\$/.test(hash1) && !String(row(email)?.reset_token).includes(code1));
check('step 1: code expires in 10 minutes', Math.abs(Number(exp1) - (t0 + 10 * 60 * 1000)) < 60 * 1000 && tries1 === '0', { exp1, t0 });

// Step 2
r = await legacy().call('/api/auth/verify-reset-code', 'POST', { email, reset_code: '12ab' });
check('step 2: malformed code rejected (400)', r.status === 400, r.data);
r = await legacy().call('/api/auth/verify-reset-code', 'POST', { email, reset_code: wrongOf(code1) });
check('step 2: wrong code rejected (400 invalid_code)', r.status === 400 && r.data.code === 'invalid_code', r.data);
check('step 2: wrong try is counted', String(row(email)?.reset_token || '').split('|')[2] === '1');
r = await legacy().call('/api/auth/verify-reset-code', 'POST', { email: `nobody-${uniq}@reset.test`, reset_code: code1 });
check('step 2: unknown email gets the same generic error', r.status === 400 && r.data.code === 'invalid_code', r.data);
r = await legacy().call('/api/auth/verify-reset-code', 'POST', { email, reset_code: code1.slice(0, 3) + ' ' + code1.slice(3) });
check('step 2: correct code verified on the server (spaces allowed)', r.status === 200 && r.data.verified === true, r.data);
check('step 2: legacy mode returns no ticket and no code', !r.data.reset_ticket && !JSON.stringify(r.data).includes(code1));
check('step 2: verifying does not use up the code (needed for step 3)', !!row(email)?.reset_token);

// Step 3 — backend checks the code again.
r = await legacy().call('/api/auth/reset-password', 'POST', { email, reset_code: wrongOf(code1), password: 'NewPassword123' });
check('step 3: wrong code rejected even after step 2 passed', r.status === 400, r.data);
r = await legacy().call('/api/auth/reset-password', 'POST', { email, reset_code: code1, password: 'short' });
check('step 3: password under 8 characters rejected', r.status === 400, r.data);
r = await legacy().call('/api/auth/reset-password', 'POST', { email, password: 'NewPassword123' });
check('step 3: missing code rejected', r.status === 400, r.data);
r = await legacy().call('/api/auth/reset-password', 'POST', { email, reset_code: code1, password: 'NewPassword123' });
check('step 3: password changed (200, "Password changed. Please sign in.")', r.status === 200 && r.data.message === 'Password changed. Please sign in.', r.data);
check('step 3: new password stored as a bcrypt hash', /^\$2[aby]\$10\$/.test(row(email)?.password_hash || '') && !String(row(email)?.password_hash).includes('NewPassword123'));
check('step 3: used code cancelled', !row(email)?.reset_token);
check('step 3: used code cannot be reused', (await legacy().call('/api/auth/reset-password', 'POST', { email, reset_code: code1, password: 'Another123456' })).status === 400);
check('step 3: used code cannot be verified again', (await legacy().call('/api/auth/verify-reset-code', 'POST', { email, reset_code: code1 })).status === 400);
check('sign in works with the new password', (await legacy().call('/api/auth/login', 'POST', { email, password: 'NewPassword123' })).status === 200);
check('old password no longer works', (await legacy().call('/api/auth/login', 'POST', { email, password: 'OldPassword123' })).status === 401);

// Five wrong tries cancel the code.
const email2 = `reset3b-${uniq}@reset.test`;
await legacy().call('/api/auth/register', 'POST', { name: 'Reset Tries', email: email2, password: 'OldPassword123', role: 'elderly' });
await legacy().call('/api/auth/forgot-password', 'POST', { email: email2 });
const code2 = latestCode(email2);
const codes = [];
for (let i = 0; i < 5; i++) codes.push((await legacy().call('/api/auth/verify-reset-code', 'POST', { email: email2, reset_code: wrongOf(code2) })).data.code);
check('wrong tries 1-4 say invalid_code, try 5 says attempts_exceeded', codes.slice(0, 4).every((c) => c === 'invalid_code') && codes[4] === 'attempts_exceeded', codes);
check('after 5 wrong tries the code is cancelled in the database', !row(email2)?.reset_token);
check('after 5 wrong tries the correct code no longer works', (await legacy().call('/api/auth/verify-reset-code', 'POST', { email: email2, reset_code: code2 })).status === 400);

// Resend: newest code works, previous one does not.
await legacy().call('/api/auth/forgot-password', 'POST', { email: email2 });
const code3 = latestCode(email2);
await legacy().call('/api/auth/forgot-password', 'POST', { email: email2 });
const code4 = latestCode(email2);
check('resend issues a fresh code', /^\d{6}$/.test(code4));
if (code3 !== code4) check('resend: the previous code is replaced', (await legacy().call('/api/auth/verify-reset-code', 'POST', { email: email2, reset_code: code3 })).status === 400);
check('resend: the newest code verifies', (await legacy().call('/api/auth/verify-reset-code', 'POST', { email: email2, reset_code: code4 })).status === 200);

// Expired code.
const [h, , tr] = String(row(email2).reset_token).split('|');
db.prepare('UPDATE users SET reset_token=? WHERE id=?').run(`${h}|${Date.now() - 1000}|${tr}`, row(email2).id);
r = await legacy().call('/api/auth/verify-reset-code', 'POST', { email: email2, reset_code: code4 });
check('expired code rejected at step 2 (expired_code)', r.status === 400 && r.data.code === 'expired_code', r.data);
check('expired code is cleared', !row(email2)?.reset_token);

// Existing login / register untouched.
check('demo login still works', (await legacy().call('/api/auth/login', 'POST', { email: 'family@demo.local', password: 'family123' })).status === 200);

// ============================ Provider mode (Supabase-style OTP) ============================
const loc = client(localBase);
const otps = () => (fs.existsSync(otpLog) ? fs.readFileSync(otpLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const latestOtp = (purpose, em) => [...otps()].reverse().find((x) => x.purpose === purpose && x.email === em)?.code || '';
const pEmail = `reset3p-${uniq}@reset.test`;
r = await loc.call('/api/auth/register', 'POST', { name: 'Provider Reset', email: pEmail, password: 'OldPassword123!', role: 'elderly' });
check('provider: user registered', r.status === 201, r.data);
r = await loc.call('/api/auth/forgot-password', 'POST', { email: pEmail });
const otp = latestOtp('recovery', pEmail);
check('provider: step 1 sends a 6-digit OTP', r.status === 200 && /^\d{6}$/.test(otp), r.data);
r = await loc.call('/api/auth/verify-reset-code', 'POST', { email: pEmail, reset_code: wrongOf(otp) });
check('provider: wrong OTP rejected at step 2', r.status === 400, r.data);
r = await loc.call('/api/auth/verify-reset-code', 'POST', { email: pEmail, reset_code: otp });
const ticket = r.data.reset_ticket;
check('provider: correct OTP verified and a reset ticket issued', r.status === 200 && r.data.verified === true && /^[0-9A-F]{48}$/.test(ticket || ''), r.data);
r = await loc.call('/api/auth/reset-password', 'POST', { email: pEmail, otp_code: otp, password: 'NewPassword123!' });
check('provider: OTP is single-use once verified', r.status === 400, r.data);
r = await loc.call('/api/auth/reset-password', 'POST', { email: pEmail, reset_ticket: 'F'.repeat(48), password: 'NewPassword123!' });
check('provider: wrong ticket rejected at step 3', r.status === 400, r.data);
r = await loc.call('/api/auth/reset-password', 'POST', { email: pEmail, reset_ticket: ticket, password: 'NewPassword123!' });
check('provider: password changed with the verified ticket', r.status === 200 && r.data.message === 'Password changed. Please sign in.', r.data);
check('provider: ticket cannot be reused', (await loc.call('/api/auth/reset-password', 'POST', { email: pEmail, reset_ticket: ticket, password: 'Another123456!' })).status === 400);
check('provider: sign in works with the new password', (await client(localBase).call('/api/auth/login', 'POST', { email: pEmail, password: 'NewPassword123!' })).status === 200);
check('provider: old password no longer works', (await client(localBase).call('/api/auth/login', 'POST', { email: pEmail, password: 'OldPassword123!' })).status === 401);

// ============================ Frontend ============================
const src = fs.readFileSync(path.join(root, 'frontend', 'src', 'components', 'AuthPage.jsx'), 'utf8');
const forgot = src.slice(src.indexOf("{mode === 'forgot' && ("), src.indexOf("{mode === 'verify' && ("));
const block = (n) => { const i = forgot.indexOf(`{resetStep === ${n} && (`); const j = n < 3 ? forgot.indexOf(`{resetStep === ${n + 1} && (`) : forgot.length; return i < 0 ? '' : forgot.slice(i, j); };
check('page shows step numbers 1-3 with the current step highlighted', /<ResetSteps step=\{resetStep\} \/>/.test(src) && /aria-current=\{state === 'current' \? 'step'/.test(src) && /'Email', 'Verify code', 'New password'/.test(src));
check('step 1 shows only the email field and "Request reset code"', /label="Email address"/.test(block(1)) && /Request reset code/.test(block(1)) && !/Reset code"|New password/.test(block(1)));
check('step 2 shows only the reset code, "Verify code" and "Resend code"', /label="Reset code"/.test(block(2)) && /'Verify code'/.test(block(2)) && /Resend code/.test(block(2)) && !/PasswordField/.test(block(2)));
check('new password fields only exist in step 3', /label="New password"/.test(block(3)) && /label="Confirm new password"/.test(block(3)) && (forgot.match(/PasswordField/g) || []).length === 2);
check('step 3 is reached only after the server verifies the code', /post\('\/api\/auth\/verify-reset-code'/.test(src) && /setResetStep\(3\)/.test(src) && (src.match(/setResetStep\(3\)/g) || []).length === 1);
check('5 wrong tries send the user back to step 1', /RESET_MAX_TRIES = 5/.test(src) && /attempts_exceeded/.test(src) && /restartReset\(\)/.test(src));
check('"Code sent" and "Password changed" messages', /Code sent\. Check your email and spam folder\./.test(src) && /Password changed\. Please sign in\./.test(src) && /Code verified/.test(src));
check('passwords must match and be 8+ characters', /Passwords do not match\./.test(src) && /form\.password\.length < 8/.test(src));
check('"Back to sign in" shown on every step (outside the step blocks)', /Back to sign in/.test(forgot) && !/Back to sign in/.test(block(1) + block(2)));
check('no secret keys in the page', !/service_role|re_[A-Za-z0-9]{8,}|SUPABASE_SERVICE/.test(src));

console.log(`\nRESET 3-STEP TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
