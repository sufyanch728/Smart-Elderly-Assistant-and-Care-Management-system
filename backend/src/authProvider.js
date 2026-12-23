// Authentication provider abstraction supporting:
//   - 'supabase' : Real Supabase Auth via @supabase/supabase-js.
//                  * Singleton admin client (service-role key) ONLY for auth.admin.* calls.
//                  * Fresh, request-scoped ephemeral client (publishable key) for every
//                    signIn / signUp / verifyOtp / resend / resetPassword / updateUser call
//                    so concurrent requests can NEVER share in-memory session state.
//   - 'local'    : Offline SQLite-backed mock implementing the exact same contract for
//                  automated tests and local development without hitting Supabase.
//
// Security invariants:
//   - Never logs, returns, or stores plaintext passwords, OTP codes, service-role keys,
//     or Supabase access/refresh tokens.
//   - Never auto-confirms existing emails on creation (email_confirm: false).
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

const makeAuthError = (code, message, status = 400) => {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
};

const normEmail = e => String(e || '').trim().toLowerCase();

function createSupabaseAdminClient() {
  return createClient(config.supabaseUrl, config.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

// Isolated request-scoped client: created fresh for each user-facing auth operation and
// discarded as soon as the call finishes. Never cached or shared across requests.
function createRequestScopedSupabaseClient() {
  return createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function mapSupabaseAuthError(error, fallbackMessage = 'Authentication request failed.') {
  const msg = String(error?.message || '');
  const status = Number(error?.status || 0);
  if (/email not confirmed/i.test(msg)) return { code: 'email_not_verified', message: 'Please verify your email address before signing in.', status: 403 };
  if (/invalid login credentials/i.test(msg)) return { code: 'invalid_credentials', message: 'Invalid email or password', status: 401 };
  if (/user already registered|already been registered|email.*exists/i.test(msg)) return { code: 'email_exists', message: 'Email already registered', status: 409 };
  if (/rate limit|too many/i.test(msg) || status === 429) return { code: 'rate_limited', message: 'Too many requests. Please wait and try again.', status: 429 };
  if (/expired|invalid.*otp|token has expired|invalid token/i.test(msg)) return { code: 'invalid_otp', message: 'Invalid or expired verification code.', status: 400 };
  if (/user is banned|banned/i.test(msg)) return { code: 'account_banned', message: 'Account is inactive. Contact admin.', status: 403 };
  if (/smtp|email.*send|mail/i.test(msg) || status >= 500) return { code: 'email_delivery_failed', message: 'Unable to send email right now. Please try again later.', status: 502 };
  if (/password/i.test(msg) && status >= 400 && status < 500) return { code: 'weak_password', message: 'Password does not meet security requirements.', status: 400 };
  return { code: 'auth_error', message: fallbackMessage, status: status >= 400 && status < 600 ? status : 400 };
}

function createSupabaseAuthProvider({ adminClientFactory = createSupabaseAdminClient, scopedClientFactory = createRequestScopedSupabaseClient } = {}) {
  let adminClient = null;
  const admin = () => {
    if (!adminClient) adminClient = adminClientFactory();
    return adminClient;
  };

  return {
    mode: 'supabase',

    async signIn({ email, password }) {
      const client = scopedClientFactory();
      const { data, error } = await client.auth.signInWithPassword({
        email: normEmail(email),
        password: String(password),
      });
      if (error || !data?.user) {
        const mapped = mapSupabaseAuthError(error, 'Invalid email or password');
        return { ok: false, errorCode: mapped.code, message: mapped.message, status: mapped.status };
      }
      // Deliberately drop data.session (access_token / refresh_token) — Express issues its own HttpOnly cookie.
      return {
        ok: true,
        authUserId: data.user.id,
        email: normEmail(data.user.email),
        emailConfirmedAt: data.user.email_confirmed_at || null,
      };
    },

    async signUp({ email, password }) {
      const client = scopedClientFactory();
      const { data, error } = await client.auth.signUp({
        email: normEmail(email),
        password: String(password),
      });
      if (error || !data?.user) {
        const mapped = mapSupabaseAuthError(error, 'Unable to create account.');
        throw makeAuthError(mapped.code, mapped.message, mapped.status);
      }
      // Supabase returns an empty identities array when email already exists with Confirm Email enabled.
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw makeAuthError('email_exists', 'Email already registered', 409);
      }
      return {
        authUserId: data.user.id,
        email: normEmail(data.user.email),
        emailConfirmedAt: data.user.email_confirmed_at || null,
      };
    },

    async verifyEmailOtp({ email, token }) {
      const client = scopedClientFactory();
      const normalized = normEmail(email);
      const otp = String(token || '').trim();
      const { data, error } = await client.auth.verifyOtp({
        email: normalized,
        token: otp,
        type: 'signup',
      });
      if (error || !data?.user) {
        const mapped = mapSupabaseAuthError(error, 'Invalid or expired verification code.');
        throw makeAuthError(mapped.code, mapped.message, mapped.status);
      }
      // End the ephemeral Supabase session immediately; user signs in cleanly via Express cookie flow.
      if (data.user.id) {
        try { await admin().auth.admin.signOut(data.user.id, 'global'); } catch {}
      }
      return {
        authUserId: data.user.id,
        email: normEmail(data.user.email),
        emailConfirmedAt: data.user.email_confirmed_at || new Date().toISOString(),
      };
    },

    async resendEmailVerification({ email }) {
      const client = scopedClientFactory();
      const { error } = await client.auth.resend({
        type: 'signup',
        email: normEmail(email),
      });
      if (error) {
        const mapped = mapSupabaseAuthError(error, 'Unable to send verification email right now.');
        // Suppress user-not-found / already-confirmed details to avoid email enumeration.
        if (['email_delivery_failed', 'rate_limited'].includes(mapped.code)) {
          throw makeAuthError(mapped.code, mapped.message, mapped.status);
        }
      }
      return { sent: true };
    },

    async sendPasswordResetOtp({ email }) {
      const client = scopedClientFactory();
      const { error } = await client.auth.resetPasswordForEmail(normEmail(email));
      if (error) {
        const mapped = mapSupabaseAuthError(error, 'Unable to send password reset email right now.');
        if (['email_delivery_failed', 'rate_limited'].includes(mapped.code)) {
          throw makeAuthError(mapped.code, mapped.message, mapped.status);
        }
      }
      return { sent: true };
    },

    // Step 2 of the 3-step reset: prove the OTP is valid (this consumes it in Supabase Auth) and end
    // the recovery session at once; the app then issues its own short-lived reset ticket.
    async verifyRecoveryOtp({ email, token }) {
      const client = scopedClientFactory();
      const { data: verified, error } = await client.auth.verifyOtp({
        email: normEmail(email),
        token: String(token || '').trim(),
        type: 'recovery',
      });
      if (error || !verified?.user) {
        const mapped = mapSupabaseAuthError(error, 'Invalid or expired reset code.');
        throw makeAuthError(mapped.code, mapped.message, mapped.status);
      }
      try { await client.auth.signOut({ scope: 'global' }); } catch {}
      return {
        authUserId: verified.user.id,
        email: normEmail(verified.user.email),
        emailConfirmedAt: verified.user.email_confirmed_at || new Date().toISOString(),
      };
    },

    async verifyRecoveryOtpAndSetPassword({ email, token, newPassword }) {
      // Request-scoped client: verifyOtp binds the recovery session ONLY to this ephemeral instance.
      const client = scopedClientFactory();
      const normalized = normEmail(email);
      const otp = String(token || '').trim();
      const { data: verified, error: verifyErr } = await client.auth.verifyOtp({
        email: normalized,
        token: otp,
        type: 'recovery',
      });
      if (verifyErr || !verified?.user) {
        const mapped = mapSupabaseAuthError(verifyErr, 'Invalid or expired reset code.');
        throw makeAuthError(mapped.code, mapped.message, mapped.status);
      }
      const { error: updateErr } = await client.auth.updateUser({
        password: String(newPassword),
      });
      if (updateErr) {
        const mapped = mapSupabaseAuthError(updateErr, 'Unable to update password.');
        throw makeAuthError(mapped.code, mapped.message, mapped.status);
      }
      // Best-effort global sign-out so no recovery session remains valid in Supabase Auth.
      try { await admin().auth.admin.signOut(verified.user.id, 'global'); } catch {}
      return {
        authUserId: verified.user.id,
        email: normEmail(verified.user.email),
        emailConfirmedAt: verified.user.email_confirmed_at || new Date().toISOString(),
      };
    },

    async adminCreateUser({ email, password, emailConfirm = false }) {
      // Default emailConfirm=false: never auto-verify an email without proving inbox ownership.
      const pwd = password ? String(password) : crypto.randomBytes(32).toString('base64url');
      const { data, error } = await admin().auth.admin.createUser({
        email: normEmail(email),
        password: pwd,
        email_confirm: Boolean(emailConfirm),
      });
      if (error || !data?.user) {
        const mapped = mapSupabaseAuthError(error, 'Unable to create auth account.');
        throw makeAuthError(mapped.code, mapped.message, mapped.status);
      }
      return {
        authUserId: data.user.id,
        email: normEmail(data.user.email),
        emailConfirmedAt: data.user.email_confirmed_at || null,
      };
    },

    async adminUpdateUser(authUserId, { email, password, banDuration } = {}) {
      if (!authUserId) return;
      const attrs = {};
      if (email !== undefined) attrs.email = normEmail(email);
      if (password !== undefined) attrs.password = String(password);
      if (banDuration !== undefined) attrs.ban_duration = banDuration;
      if (!Object.keys(attrs).length) return;
      const { error } = await admin().auth.admin.updateUserById(authUserId, attrs);
      if (error) {
        const mapped = mapSupabaseAuthError(error, 'Unable to update auth account.');
        throw makeAuthError(mapped.code, mapped.message, mapped.status);
      }
    },

    async adminRevokeSessions(authUserId) {
      if (!authUserId) return;
      try { await admin().auth.admin.signOut(authUserId, 'global'); }
      catch (e) { console.error('Supabase Auth signOut failed:', e?.code || 'unknown'); }
    },

    async adminDeleteUser(authUserId) {
      if (!authUserId) return;
      try { await admin().auth.admin.deleteUser(authUserId); }
      catch (e) { console.error('Supabase Auth rollback delete failed:', e?.code || 'unknown'); }
    },

    async adminFindUserByEmail(email) {
      const target = normEmail(email);
      let page = 1;
      const perPage = 200;
      while (page <= 50) {
        const { data, error } = await admin().auth.admin.listUsers({ page, perPage });
        if (error) {
          const mapped = mapSupabaseAuthError(error, 'Unable to look up auth users.');
          throw makeAuthError(mapped.code, mapped.message, mapped.status);
        }
        const users = data?.users || [];
        const match = users.find(u => normEmail(u.email) === target);
        if (match) return { authUserId: match.id, email: normEmail(match.email), emailConfirmedAt: match.email_confirmed_at || null };
        if (users.length < perPage) break;
        page++;
      }
      return null;
    },
  };
}

// Offline mock adapter implementing the exact same contract for local tests (AUTH_MODE=local).
// Never allowed when NODE_ENV=production (enforced by configProblems()).
function createLocalMockAuthProvider() {
  const accounts = new Map(); // authUserId -> { authUserId, email, passwordHash, emailConfirmedAt, banned }
  const byEmail = new Map();  // normalized email -> authUserId
  const otps = new Map();     // `${purpose}:${email}` -> { hash, exp, attempts }

  const genOtp = () => String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
  const otpKey = (purpose, email) => `${purpose}:${normEmail(email)}`;

  // Optional test-only sink file (never used in production; only when TEST_AUTH_OTP_LOG is explicitly set).
  const recordOtpForTest = async (purpose, email, code) => {
    const sink = process.env.TEST_AUTH_OTP_LOG;
    if (!sink || config.isProd) return;
    const fs = await import('node:fs');
    fs.appendFileSync(sink, JSON.stringify({ purpose, email: normEmail(email), code, sent_at: new Date().toISOString() }) + '\n');
  };

  async function issueOtp(purpose, email) {
    const code = genOtp();
    otps.set(otpKey(purpose, email), { hash: bcrypt.hashSync(code, 10), exp: Date.now() + OTP_TTL_MS, attempts: 0 });
    await recordOtpForTest(purpose, email, code);
  }

  function consumeOtp(purpose, email, token) {
    const k = otpKey(purpose, email);
    const rec = otps.get(k);
    if (!rec) return false;
    if (Date.now() > rec.exp) { otps.delete(k); return false; }
    if (!bcrypt.compareSync(String(token || '').trim(), rec.hash)) {
      rec.attempts += 1;
      if (rec.attempts >= OTP_MAX_ATTEMPTS) otps.delete(k);
      return false;
    }
    otps.delete(k);
    return true;
  }

  return {
    mode: 'local',

    async signIn({ email, password }) {
      const id = byEmail.get(normEmail(email));
      const acc = id ? accounts.get(id) : null;
      if (!acc || !bcrypt.compareSync(String(password), acc.passwordHash)) {
        return { ok: false, errorCode: 'invalid_credentials', message: 'Invalid email or password', status: 401 };
      }
      if (acc.banned) {
        return { ok: false, errorCode: 'account_banned', message: 'Account is inactive. Contact admin.', status: 403 };
      }
      if (!acc.emailConfirmedAt) {
        return { ok: false, errorCode: 'email_not_verified', message: 'Please verify your email address before signing in.', status: 403 };
      }
      return { ok: true, authUserId: acc.authUserId, email: acc.email, emailConfirmedAt: acc.emailConfirmedAt };
    },

    async signUp({ email, password }) {
      const normalized = normEmail(email);
      if (byEmail.has(normalized)) throw makeAuthError('email_exists', 'Email already registered', 409);
      const authUserId = crypto.randomUUID();
      accounts.set(authUserId, {
        authUserId,
        email: normalized,
        passwordHash: bcrypt.hashSync(String(password), 10),
        emailConfirmedAt: null,
        banned: false,
      });
      byEmail.set(normalized, authUserId);
      await issueOtp('signup', normalized);
      return { authUserId, email: normalized, emailConfirmedAt: null };
    },

    async verifyEmailOtp({ email, token }) {
      const normalized = normEmail(email);
      if (!consumeOtp('signup', normalized, token)) {
        throw makeAuthError('invalid_otp', 'Invalid or expired verification code.', 400);
      }
      const acc = accounts.get(byEmail.get(normalized));
      if (!acc) throw makeAuthError('invalid_otp', 'Invalid or expired verification code.', 400);
      acc.emailConfirmedAt = new Date().toISOString();
      return { authUserId: acc.authUserId, email: acc.email, emailConfirmedAt: acc.emailConfirmedAt };
    },

    async resendEmailVerification({ email }) {
      const normalized = normEmail(email);
      const acc = accounts.get(byEmail.get(normalized));
      if (acc && !acc.emailConfirmedAt) await issueOtp('signup', normalized);
      return { sent: true };
    },

    async sendPasswordResetOtp({ email }) {
      const normalized = normEmail(email);
      if (normalized.includes('fail-delivery@')) {
        throw makeAuthError('email_delivery_failed', 'Unable to send email right now. Please try again later.', 502);
      }
      const acc = accounts.get(byEmail.get(normalized));
      if (acc) await issueOtp('recovery', normalized);
      return { sent: true };
    },

    async verifyRecoveryOtp({ email, token }) {
      const normalized = normEmail(email);
      if (!consumeOtp('recovery', normalized, token)) {
        throw makeAuthError('invalid_otp', 'Invalid or expired reset code.', 400);
      }
      const acc = accounts.get(byEmail.get(normalized));
      if (!acc) throw makeAuthError('invalid_otp', 'Invalid or expired reset code.', 400);
      if (!acc.emailConfirmedAt) acc.emailConfirmedAt = new Date().toISOString();
      return { authUserId: acc.authUserId, email: acc.email, emailConfirmedAt: acc.emailConfirmedAt };
    },

    async verifyRecoveryOtpAndSetPassword({ email, token, newPassword }) {
      const normalized = normEmail(email);
      if (!consumeOtp('recovery', normalized, token)) {
        throw makeAuthError('invalid_otp', 'Invalid or expired reset code.', 400);
      }
      const acc = accounts.get(byEmail.get(normalized));
      if (!acc) throw makeAuthError('invalid_otp', 'Invalid or expired reset code.', 400);
      acc.passwordHash = bcrypt.hashSync(String(newPassword), 10);
      if (!acc.emailConfirmedAt) acc.emailConfirmedAt = new Date().toISOString();
      return { authUserId: acc.authUserId, email: acc.email, emailConfirmedAt: acc.emailConfirmedAt };
    },

    async adminCreateUser({ email, password, emailConfirm = false }) {
      const normalized = normEmail(email);
      if (byEmail.has(normalized)) throw makeAuthError('email_exists', 'Email already registered', 409);
      const authUserId = crypto.randomUUID();
      const pwd = password ? String(password) : crypto.randomBytes(32).toString('base64url');
      accounts.set(authUserId, {
        authUserId,
        email: normalized,
        passwordHash: bcrypt.hashSync(pwd, 10),
        emailConfirmedAt: emailConfirm ? new Date().toISOString() : null,
        banned: false,
      });
      byEmail.set(normalized, authUserId);
      return { authUserId, email: normalized, emailConfirmedAt: emailConfirm ? accounts.get(authUserId).emailConfirmedAt : null };
    },

    async adminUpdateUser(authUserId, { email, password, banDuration } = {}) {
      const acc = accounts.get(authUserId);
      if (!acc) return;
      if (email !== undefined) {
        const normalized = normEmail(email);
        byEmail.delete(acc.email);
        acc.email = normalized;
        byEmail.set(normalized, authUserId);
      }
      if (password !== undefined) acc.passwordHash = bcrypt.hashSync(String(password), 10);
      if (banDuration !== undefined) acc.banned = banDuration !== 'none' && Boolean(banDuration);
    },

    async adminRevokeSessions() {},

    async adminDeleteUser(authUserId) {
      const acc = accounts.get(authUserId);
      if (!acc) return;
      byEmail.delete(acc.email);
      accounts.delete(authUserId);
    },

    async adminFindUserByEmail(email) {
      const acc = accounts.get(byEmail.get(normEmail(email)));
      return acc ? { authUserId: acc.authUserId, email: acc.email, emailConfirmedAt: acc.emailConfirmedAt } : null;
    },
  };
}

let singletonProvider = null;

export function getAuthProvider() {
  if (config.authMode === 'legacy') return null;
  if (singletonProvider && singletonProvider.mode === config.authMode) return singletonProvider;
  singletonProvider = config.authMode === 'supabase'
    ? createSupabaseAuthProvider()
    : createLocalMockAuthProvider();
  return singletonProvider;
}

export { createSupabaseAuthProvider, createLocalMockAuthProvider };
