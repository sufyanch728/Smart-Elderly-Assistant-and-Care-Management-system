// Unit & contract tests for the real Supabase Auth provider adapter (createSupabaseAuthProvider)
// and AUTH_MODE configuration matrix. Uses injected stub clients so zero network calls occur.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSupabaseAuthProvider } from '../backend/src/authProvider.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)); }
};

// Track every scoped client instance created to verify strict request-level isolation.
const createdScopedClients = [];
const adminCalls = [];
const usersDb = new Map();

const stubAdmin = {
  auth: {
    admin: {
      async createUser(attrs) {
        adminCalls.push({ fn: 'createUser', attrs });
        const id = `uuid-${adminCalls.length}`;
        usersDb.set(id, { id, email: attrs.email, email_confirmed_at: attrs.email_confirm ? new Date().toISOString() : null });
        return { data: { user: usersDb.get(id) }, error: null };
      },
      async updateUserById(id, attrs) {
        adminCalls.push({ fn: 'updateUserById', id, attrs });
        return { data: { user: { id, ...attrs } }, error: null };
      },
      async signOut(id, scope) {
        adminCalls.push({ fn: 'signOut', id, scope });
        return { error: null };
      },
      async deleteUser(id) {
        adminCalls.push({ fn: 'deleteUser', id });
        usersDb.delete(id);
        return { error: null };
      },
      async listUsers({ page, perPage }) {
        adminCalls.push({ fn: 'listUsers', page, perPage });
        if (page === 1) {
          return { data: { users: Array.from({ length: perPage }, (_, i) => ({ id: `p1-${i}`, email: `u${i}@example.test` })) }, error: null };
        }
        return { data: { users: [{ id: 'p2-match', email: 'needle@example.test', email_confirmed_at: null }] }, error: null };
      },
    },
  },
};

const makeScopedFactory = () => () => {
  const clientId = createdScopedClients.length + 1;
  const calls = [];
  const client = {
    id: clientId,
    calls,
    auth: {
      async signInWithPassword({ email, password }) {
        calls.push(['signInWithPassword', email]);
        if (password === 'unverified') return { data: { user: null }, error: { message: 'Email not confirmed', status: 400 } };
        if (password === 'bad') return { data: { user: null }, error: { message: 'Invalid login credentials', status: 400 } };
        return {
          data: {
            user: { id: 'u-1', email, email_confirmed_at: '2026-01-01T00:00:00Z' },
            session: { access_token: 'SECRET_ACCESS_TOKEN', refresh_token: 'SECRET_REFRESH_TOKEN' },
          },
          error: null,
        };
      },
      async signUp({ email }) {
        calls.push(['signUp', email]);
        if (email === 'dup@example.test') return { data: { user: { id: 'dup', email, identities: [] } }, error: null };
        return { data: { user: { id: 'u-new', email, identities: [{ id: 'id-1' }], email_confirmed_at: null } }, error: null };
      },
      async verifyOtp({ email, token, type }) {
        calls.push(['verifyOtp', email, type]);
        if (token !== '123456') return { data: { user: null }, error: { message: 'Token has expired or is invalid', status: 403 } };
        client._verified = true;
        return { data: { user: { id: 'u-rec', email, email_confirmed_at: '2026-01-02T00:00:00Z' } }, error: null };
      },
      async updateUser({ password }) {
        calls.push(['updateUser', Boolean(password)]);
        if (!client._verified) return { error: { message: 'Auth session missing', status: 401 } };
        return { data: { user: { id: 'u-rec' } }, error: null };
      },
      async resend({ type, email }) {
        calls.push(['resend', type, email]);
        return { error: null };
      },
      async resetPasswordForEmail(email) {
        calls.push(['resetPasswordForEmail', email]);
        if (email === 'smtp-fail@example.test') return { error: { message: 'SMTP error', status: 500 } };
        return { error: null };
      },
    },
  };
  createdScopedClients.push(client);
  return client;
};

const provider = createSupabaseAuthProvider({
  adminClientFactory: () => stubAdmin,
  scopedClientFactory: makeScopedFactory(),
});

// 1. signIn drops Supabase session tokens and maps errors safely.
const okLogin = await provider.signIn({ email: 'Alice@Example.Test', password: 'good' });
check('signIn returns normalized user without Supabase tokens',
  okLogin.ok && okLogin.authUserId === 'u-1' && !JSON.stringify(okLogin).includes('SECRET_ACCESS_TOKEN') && !JSON.stringify(okLogin).includes('SECRET_REFRESH_TOKEN'));
const unvLogin = await provider.signIn({ email: 'a@b.com', password: 'unverified' });
check('signIn maps unverified email to 403 email_not_verified', !unvLogin.ok && unvLogin.errorCode === 'email_not_verified' && unvLogin.status === 403);
const badLogin = await provider.signIn({ email: 'a@b.com', password: 'bad' });
check('signIn maps invalid credentials to 401', !badLogin.ok && badLogin.errorCode === 'invalid_credentials' && badLogin.status === 401);

// 2. Every operation used a DISTINCT request-scoped client.
const countBefore = createdScopedClients.length;
await provider.signUp({ email: 'new@example.test', password: 'password123' });
await provider.resendEmailVerification({ email: 'new@example.test' });
await provider.sendPasswordResetOtp({ email: 'new@example.test' });
await provider.verifyRecoveryOtpAndSetPassword({ email: 'new@example.test', token: '123456', newPassword: 'newpassword123' });
check('each user-facing auth call creates a fresh isolated client', createdScopedClients.length === countBefore + 4 && new Set(createdScopedClients.map(c => c.id)).size === createdScopedClients.length);

const recClient = createdScopedClients.at(-1);
check('recovery OTP verifyOtp + updateUser run on the SAME isolated client',
  recClient.calls.some(c => c[0] === 'verifyOtp' && c[2] === 'recovery') && recClient.calls.some(c => c[0] === 'updateUser'));
check('recovery flow calls global signOut on admin client',
  adminCalls.some(c => c.fn === 'signOut' && c.id === 'u-rec' && c.scope === 'global'));

// 3. Duplicate signUp (empty identities array) throws 409.
let dupErr = null;
try { await provider.signUp({ email: 'dup@example.test', password: 'password123' }); } catch (e) { dupErr = e; }
check('signUp detects empty identities as email_exists (409)', dupErr?.code === 'email_exists' && dupErr?.status === 409);

// 4. Invalid OTP maps to 400 invalid_otp.
let otpErr = null;
try { await provider.verifyRecoveryOtpAndSetPassword({ email: 'x@example.test', token: '000000', newPassword: 'password123' }); } catch (e) { otpErr = e; }
check('verifyRecoveryOtpAndSetPassword rejects invalid OTP with 400', otpErr?.code === 'invalid_otp' && otpErr?.status === 400);

// 5. SMTP failure surfaces 502 email_delivery_failed.
let smtpErr = null;
try { await provider.sendPasswordResetOtp({ email: 'smtp-fail@example.test' }); } catch (e) { smtpErr = e; }
check('sendPasswordResetOtp surfaces SMTP error as 502', smtpErr?.code === 'email_delivery_failed' && smtpErr?.status === 502);

// 6. adminCreateUser defaults email_confirm to false (never auto-verifies ownership).
await provider.adminCreateUser({ email: 'existing@example.test' });
const createCall = adminCalls.find(c => c.fn === 'createUser');
check('adminCreateUser defaults email_confirm to false', createCall?.attrs?.email_confirm === false);
check('adminCreateUser generates random unusable password when omitted', typeof createCall?.attrs?.password === 'string' && createCall.attrs.password.length >= 32);

// 7. adminUpdateUser syncs email and ban_duration.
await provider.adminUpdateUser('u-1', { email: 'NEW@example.test', banDuration: '876000h' });
const updCall = adminCalls.find(c => c.fn === 'updateUserById');
check('adminUpdateUser syncs normalized email and ban_duration', updCall?.attrs?.email === 'new@example.test' && updCall?.attrs?.ban_duration === '876000h');

// 8. adminFindUserByEmail paginates across multiple pages.
const found = await provider.adminFindUserByEmail('NEEDLE@example.test');
check('adminFindUserByEmail finds user on page 2 case-insensitively', found?.authUserId === 'p2-match');

// 9. Config matrix checks across auth modes (production safety).
const checkConfig = (extraEnv) => {
  const cfgUrl = pathToFileURL(path.join(root, 'backend', 'src', 'config.js')).href;
  const script = `import { configProblems } from ${JSON.stringify(cfgUrl)}; console.log(JSON.stringify(configProblems()));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, JWT_SECRET: 'a'.repeat(48), SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_dummy', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dummy', ...extraEnv },
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    throw new Error(`config check child exited ${r.status}: ${r.stderr}`);
  }
  return JSON.parse(r.stdout.trim());
};
check('prod rejects AUTH_MODE=local', checkConfig({ NODE_ENV: 'production', AUTH_MODE: 'local' }).some(m => /local.*forbidden/i.test(m)));
check('prod AUTH_MODE=supabase requires SUPABASE_PUBLISHABLE_KEY', checkConfig({ NODE_ENV: 'production', AUTH_MODE: 'supabase', SUPABASE_PUBLISHABLE_KEY: '' }).some(m => /SUPABASE_PUBLISHABLE_KEY/i.test(m)));
check('prod accepts valid AUTH_MODE=supabase', checkConfig({ NODE_ENV: 'production', AUTH_MODE: 'supabase' }).length === 0);
check('prod accepts temporary rollback AUTH_MODE=legacy', checkConfig({ NODE_ENV: 'production', AUTH_MODE: 'legacy' }).length === 0);
check('rejects unknown AUTH_MODE', checkConfig({ AUTH_MODE: 'magic' }).some(m => /AUTH_MODE must be one of/i.test(m)));
check('rejects secret key placed in SUPABASE_PUBLISHABLE_KEY', checkConfig({ AUTH_MODE: 'supabase', SUPABASE_PUBLISHABLE_KEY: 'sb_secret_wrong' }).some(m => /must be the public\/publishable key/i.test(m)));

console.log(`\nSUPABASE AUTH ADAPTER TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
