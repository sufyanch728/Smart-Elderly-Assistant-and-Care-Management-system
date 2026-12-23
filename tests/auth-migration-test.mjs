// End-to-end tests for the new authProvider flow (AUTH_MODE=local, 6-digit OTP verification
// and password recovery, unlinked existing-user onboarding, admin send-reset-email, no leaks).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const base = process.env.API_BASE;
const otpLog = process.env.TEST_AUTH_OTP_LOG;
const dbFile = process.env.TEST_SQLITE_PATH;
const serverLogFile = process.env.TEST_SERVER_LOG;

if (!base || !otpLog || !dbFile) {
  console.log('SKIP: run via npm test (needs AUTH_MODE=local isolated server)');
  process.exit(0);
}

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)); }
};

function readOtps() {
  if (!fs.existsSync(otpLog)) return [];
  return fs.readFileSync(otpLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
}
function latestOtp(purpose, email) {
  const norm = String(email).trim().toLowerCase();
  return [...readOtps()].reverse().find(x => x.purpose === purpose && x.email === norm)?.code || '';
}
function client() {
  return {
    cookie: '',
    async call(path, method = 'GET', body) {
      const res = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CareConnect',
          ...(this.cookie ? { Cookie: this.cookie } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const sc = res.headers.get('set-cookie');
      if (sc) { const v = sc.split(';')[0]; this.cookie = v.endsWith('=') ? '' : v; }
      let data = {};
      try { data = await res.json(); } catch {}
      return { status: res.status, data };
    },
  };
}

const seenOtps = [];
const db = new DatabaseSync(dbFile);
const anon = client();

// 1. setup-status reports auth_mode=local.
const st = await anon.call('/api/auth/setup-status');
check('setup-status reports auth_mode=local', st.status === 200 && st.data.auth_mode === 'local');

// 2. Register new elderly user: requires 6-digit email OTP verification, no local password hash.
const uEmail = 'verify-elder@test.local';
const reg = await anon.call('/api/auth/register', 'POST', { name: 'Verify Elder', email: uEmail, password: 'Password123!', role: 'elderly' });
const signupOtp = latestOtp('signup', uEmail);
if (signupOtp) seenOtps.push(signupOtp);
check('register returns requires_email_verification=true', reg.status === 201 && reg.data.requires_email_verification === true);
check('register sends 6-digit signup OTP', /^\d{6}$/.test(signupOtp));
check('register response does not expose OTP', !JSON.stringify(reg.data).includes(signupOtp));
const regRow = db.prepare('SELECT password_hash, auth_user_id, auth_provider, email_verified_at FROM users WHERE email=?').get(uEmail);
check('new provider user stores no local password_hash and links auth_user_id', !regRow.password_hash && !!regRow.auth_user_id && regRow.auth_provider === 'local' && !regRow.email_verified_at);

// 3. Unverified user cannot log in.
const preVerifyLogin = await anon.call('/api/auth/login', 'POST', { email: uEmail, password: 'Password123!' });
check('unverified user login blocked with 403 email_not_verified', preVerifyLogin.status === 403 && preVerifyLogin.data.code === 'email_not_verified');

// 4. Wrong OTP rejected; resend works; valid 6-digit OTP verifies email.
check('wrong verification OTP rejected', (await anon.call('/api/auth/verify-email', 'POST', { email: uEmail, token: '000000' })).status === 400);
const resend = await anon.call('/api/auth/resend-verification', 'POST', { email: uEmail });
const signupOtp2 = latestOtp('signup', uEmail);
if (signupOtp2) seenOtps.push(signupOtp2);
check('resend-verification sends a fresh 6-digit OTP', resend.status === 200 && /^\d{6}$/.test(signupOtp2));
const verified = await anon.call('/api/auth/verify-email', 'POST', { email: uEmail, token: signupOtp2 });
check('valid 6-digit OTP verifies email', verified.status === 200 && verified.data.verified === true);
const verRow = db.prepare('SELECT email_verified_at FROM users WHERE email=?').get(uEmail);
check('email_verified_at recorded only after OTP verification', Boolean(verRow.email_verified_at));

// 5. Login succeeds after verification with HttpOnly cookie and no Supabase tokens in body.
const uClient = client();
const loginOk = await uClient.call('/api/auth/login', 'POST', { email: uEmail, password: 'Password123!' });
check('verified user can log in via Express HttpOnly cookie', loginOk.status === 200 && !!uClient.cookie && !loginOk.data.token && !loginOk.data.session);

// 6. Caregiver stays pending_approval even after verifying email.
const cgEmail = 'verify-cg@test.local';
await anon.call('/api/auth/register', 'POST', { name: 'Verify CG', email: cgEmail, password: 'Password123!', role: 'caregiver' });
const cgOtp = latestOtp('signup', cgEmail);
if (cgOtp) seenOtps.push(cgOtp);
const cgVer = await anon.call('/api/auth/verify-email', 'POST', { email: cgEmail, token: cgOtp });
check('caregiver email verified but remains pending approval', cgVer.status === 200 && /approval/i.test(cgVer.data.message || ''));
check('unapproved caregiver still blocked from login after verifying email', (await client().call('/api/auth/login', 'POST', { email: cgEmail, password: 'Password123!' })).status === 403);

// 6b. Stage H: coordinator self-registration keeps email verification AND needs administrator approval.
const coEmail = 'verify-coord@test.local';
const coReg = await anon.call('/api/auth/register', 'POST', { name: 'Verify Coord', email: coEmail, password: 'Password123!', role: 'coordinator' });
check('coordinator registration requires email verification and is pending', coReg.status === 201 && coReg.data.requires_email_verification === true && coReg.data.user?.status === 'pending_approval' && /administrator approval/.test(coReg.data.message || ''), coReg.data);
const coOtp = latestOtp('signup', coEmail);
if (coOtp) seenOtps.push(coOtp);
const coVer = await anon.call('/api/auth/verify-email', 'POST', { email: coEmail, token: coOtp });
check('coordinator email verified but still waiting for administrator approval', coVer.status === 200 && /administrator approval/i.test(coVer.data.message || ''), coVer.data);
check('verified but unapproved coordinator blocked from login', (await client().call('/api/auth/login', 'POST', { email: coEmail, password: 'Password123!' })).status === 403);

// 7. Duplicate email rejected cleanly (case-insensitive).
check('duplicate case-variant registration rejected with 409', (await anon.call('/api/auth/register', 'POST', { name: 'Dup', email: uEmail.toUpperCase(), password: 'Password123!', role: 'family' })).status === 409);

// 8. Admin account created via bootstrap seed (seeded directly in SQLite as unlinked legacy user).
//    Verify admin can establish password via forgot-password OTP -> links auth_user_id cleanly.
const adminEmail = 'admin@demo.local';
const adminRowBefore = db.prepare('SELECT id, role, auth_user_id, email_verified_at FROM users WHERE email=?').get(adminEmail);
check('seeded demo admin starts unlinked and unverified', !adminRowBefore.auth_user_id && !adminRowBefore.email_verified_at);

// First create an active linked admin to test admin endpoints cleanly.
const bootAdminEmail = 'linked-admin@test.local';
const bootAdminId = 'linked-admin-id';
db.prepare("INSERT INTO users (id,name,email,phone,password_hash,role,status,token_version,auth_provider,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
  .run(bootAdminId, 'Linked Admin', bootAdminEmail, '0300', null, 'admin', 'active', '0', 'local', new Date().toISOString(), new Date().toISOString());
const aClient = client();
// Trigger forgot-password for unlinked user with no auth account yet -> generic 200, no OTP leaked.
const unregFp = await anon.call('/api/auth/forgot-password', 'POST', { email: 'nobody@test.local' });
check('unregistered email forgot-password returns generic 200', unregFp.status === 200 && /6-digit/.test(unregFp.data.message || ''));
check('unregistered email sends no OTP', !latestOtp('recovery', 'nobody@test.local'));

// 9. Delivery failure returns 502 without faking success.
check('email delivery failure returns 502', (await anon.call('/api/auth/forgot-password', 'POST', { email: 'fail-delivery@test.local' })).status === 502);

// 10. Password recovery OTP flow for verified user: old password fails, new works, session revoked, no reuse.
const fp = await anon.call('/api/auth/forgot-password', 'POST', { email: uEmail });
const recOtp = latestOtp('recovery', uEmail);
if (recOtp) seenOtps.push(recOtp);
check('forgot-password sends 6-digit recovery OTP', fp.status === 200 && /^\d{6}$/.test(recOtp));
check('forgot-password response does not expose OTP', !JSON.stringify(fp.data).includes(recOtp));
check('wrong recovery OTP rejected', (await anon.call('/api/auth/reset-password', 'POST', { email: uEmail, otp_code: '999999', password: 'NewPassword123!' })).status === 400);
const resetOk = await anon.call('/api/auth/reset-password', 'POST', { email: uEmail, otp_code: recOtp, password: 'NewPassword123!' });
check('valid 6-digit recovery OTP resets password', resetOk.status === 200);
check('existing session invalidated after password reset', (await uClient.call('/api/auth/me')).status === 401);
check('old password fails after reset', (await client().call('/api/auth/login', 'POST', { email: uEmail, password: 'Password123!' })).status === 401);
check('new password works after reset', (await client().call('/api/auth/login', 'POST', { email: uEmail, password: 'NewPassword123!' })).status === 200);
check('used recovery OTP cannot be reused', (await anon.call('/api/auth/reset-password', 'POST', { email: uEmail, otp_code: recOtp, password: 'AnotherPassword1!' })).status === 400);

// 11. Promote our verified user to admin temporarily (via DB) to test admin user-management endpoints in provider mode.
db.prepare("UPDATE users SET role='admin' WHERE email=?").run(uEmail);
await aClient.call('/api/auth/login', 'POST', { email: uEmail, password: 'NewPassword123!' });
const adminCreated = await aClient.call('/api/auth/users', 'POST', { name: 'Staff New', email: 'staff-new@test.local', role: 'coordinator' });
const staffOtp = latestOtp('recovery', 'staff-new@test.local');
if (staffOtp) seenOtps.push(staffOtp);
check('admin create user sends setup OTP and returns NO plaintext setup_code',
  adminCreated.status === 201 && adminCreated.data.setup_email_sent === true && !('setup_code' in adminCreated.data) && /^\d{6}$/.test(staffOtp));
check('plaintext legacy reset-code endpoint disabled (410) in provider mode',
  (await aClient.call(`/api/auth/users/${adminRowBefore.id}/reset-code`, 'POST')).status === 410);

// Admin triggers send-reset-email for unlinked legacy admin@demo.local -> links unverified auth user & sends OTP.
const sendExisting = await aClient.call(`/api/auth/users/${adminRowBefore.id}/send-reset-email`, 'POST');
const legacyOtp = latestOtp('recovery', adminEmail);
if (legacyOtp) seenOtps.push(legacyOtp);
const legacyAfterSend = db.prepare('SELECT id, role, auth_user_id, email_verified_at FROM users WHERE id=?').get(adminRowBefore.id);
check('admin send-reset-email links unlinked legacy user WITHOUT auto-verifying email',
  sendExisting.status === 200 && !!legacyAfterSend.auth_user_id && !legacyAfterSend.email_verified_at && /^\d{6}$/.test(legacyOtp));
const legacyReset = await anon.call('/api/auth/reset-password', 'POST', { email: adminEmail, otp_code: legacyOtp, password: 'LegacyNewPassword1!' });
const legacyAfterReset = db.prepare('SELECT id, role, auth_user_id, email_verified_at FROM users WHERE id=?').get(adminRowBefore.id);
check('legacy user establishes password via OTP, preserving original id & role and proving email ownership',
  legacyReset.status === 200 && legacyAfterReset.id === adminRowBefore.id && legacyAfterReset.role === 'admin' && Boolean(legacyAfterReset.email_verified_at));
check('migrated legacy user logs in with new password', (await client().call('/api/auth/login', 'POST', { email: adminEmail, password: 'LegacyNewPassword1!' })).status === 200);

// 12. Admin suspend immediately revokes session and blocks login.
const staffId = adminCreated.data.user.id;
await anon.call('/api/auth/reset-password', 'POST', { email: 'staff-new@test.local', otp_code: staffOtp, password: 'StaffPassword1!' });
const staffClient = client();
await staffClient.call('/api/auth/login', 'POST', { email: 'staff-new@test.local', password: 'StaffPassword1!' });
await aClient.call(`/api/auth/users/${staffId}`, 'PATCH', { status: 'inactive' });
check('suspended user session rejected immediately', (await staffClient.call('/api/auth/me')).status === 401);
check('suspended user cannot log in (banned in provider)', (await client().call('/api/auth/login', 'POST', { email: 'staff-new@test.local', password: 'StaffPassword1!' })).status === 403);

// 13. Zero OTP codes in audit logs or server logs.
const auditDump = JSON.stringify((await aClient.call('/api/audit-logs?page_size=100')).data);
const serverLogs = serverLogFile && fs.existsSync(serverLogFile) ? fs.readFileSync(serverLogFile, 'utf8') : '';
check('audit logs never contain any OTP code', seenOtps.length >= 4 && seenOtps.every(c => !auditDump.includes(c)));
check('server logs never contain any OTP code', seenOtps.every(c => !serverLogs.includes(c)));

db.close();
console.log(`\nAUTH MIGRATION (LOCAL PROVIDER) TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
