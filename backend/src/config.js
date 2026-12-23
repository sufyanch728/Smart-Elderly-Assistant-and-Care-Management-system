// Central runtime configuration, read from environment variables (backend/.env).
// No secrets are hardcoded here.
import crypto from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';
const supabaseUrl = env.SUPABASE_URL ? String(env.SUPABASE_URL).trim() : '';
const supabaseServiceKey = env.SUPABASE_SERVICE_ROLE_KEY ? String(env.SUPABASE_SERVICE_ROLE_KEY).trim() : '';
const supabasePublishableKey = env.SUPABASE_PUBLISHABLE_KEY ? String(env.SUPABASE_PUBLISHABLE_KEY).trim() : '';
const supabaseMode = Boolean(supabaseUrl && supabaseServiceKey);

// Explicit authentication mode matrix:
//   - 'legacy'   : Existing bcrypt + users.reset_token + Express cookie sessions (rollback/default for existing DB until Migration 003).
//   - 'supabase' : Supabase Auth (passwords, email verification OTP, recovery OTP) + Express HttpOnly cookie sessions.
//   - 'local'    : Offline SQLite mock implementing the exact Supabase Auth provider contract (tests & local demos only; forbidden in production).
const ALLOWED_AUTH_MODES = new Set(['legacy', 'supabase', 'local']);
const rawAuthMode = env.AUTH_MODE ? String(env.AUTH_MODE).trim().toLowerCase() : '';
const authMode = rawAuthMode || 'legacy';

const WEAK_SECRETS = new Set(['change-this-local-demo-secret', 'local-demo-secret-change-me', 'changeme', 'secret']);
const isStrongSecret = s => typeof s === 'string' && s.length >= 32 && !WEAK_SECRETS.has(s);

let jwtSecret = env.JWT_SECRET;
let jwtSecretGenerated = false;
// Local demo mode only: if no strong secret is set, use a random one for this process.
// Sessions then end whenever the server restarts. Supabase/production mode refuses to start instead.
if (!isStrongSecret(jwtSecret) && !supabaseMode && !isProd) {
  jwtSecret = crypto.randomBytes(48).toString('hex');
  jwtSecretGenerated = true;
}

const trustProxy = env.TRUST_PROXY ? (/^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY) : false;

export const config = {
  isProd,
  supabaseMode,
  supabaseUrl,
  supabaseServiceKey,
  supabasePublishableKey,
  authMode,
  appUrl: env.APP_URL ? String(env.APP_URL).trim().replace(/\/+$/, '') : 'http://127.0.0.1:5173',
  jwtSecret,
  jwtSecretGenerated,
  sessionHours: Number(env.SESSION_HOURS || 12),
  cookieName: 'se_session',
  // Secure cookies need HTTPS. Default: on in production, off for http://127.0.0.1 development.
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
  // Only needed if the frontend is served from a different origin than the API.
  corsOrigins: (env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean),
  trustProxy,
  // Transactional email for AUTH_MODE=legacy password-reset codes. Two providers:
  //   - SMTP (used when SMTP_HOST is set): e.g. Gmail + App Password; sends to any recipient.
  //   - Resend (RESEND_API_KEY): needs a verified domain to send to any recipient.
  resendApiKey: env.RESEND_API_KEY ? String(env.RESEND_API_KEY).trim() : '',
  smtpHost: env.SMTP_HOST ? String(env.SMTP_HOST).trim() : '',
  smtpPort: Number(env.SMTP_PORT || 465),
  smtpSecure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : Number(env.SMTP_PORT || 465) === 465,
  smtpUser: env.SMTP_USER ? String(env.SMTP_USER).trim() : '',
  // Gmail shows App Passwords as "abcd efgh ijkl mnop"; spaces are not part of the password.
  smtpPass: env.SMTP_PASS ? String(env.SMTP_PASS).replace(/\s+/g, '') : '',
  emailFrom: env.EMAIL_FROM ? String(env.EMAIL_FROM).trim() : '',
  emailReplyTo: env.EMAIL_REPLY_TO ? String(env.EMAIL_REPLY_TO).trim() : '',
};

export function configProblems() {
  const problems = [];
  if (!isStrongSecret(config.jwtSecret)) {
    problems.push('JWT_SECRET must be a random string of at least 32 characters (not the demo value). ' +
      'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
  }
  if (!(config.sessionHours > 0 && config.sessionHours <= 168)) {
    problems.push('SESSION_HOURS must be between 1 and 168.');
  }
  if (!ALLOWED_AUTH_MODES.has(config.authMode)) {
    problems.push(`AUTH_MODE must be one of: legacy, supabase, local (got "${config.authMode}").`);
  }
  // Explicit production behavior for all auth modes:
  if (config.isProd) {
    if (config.authMode === 'local') {
      problems.push('AUTH_MODE=local is strictly forbidden in production (NODE_ENV=production). Use AUTH_MODE=supabase (or AUTH_MODE=legacy during temporary rollback).');
    }
    if (!config.supabaseMode) {
      problems.push('Production requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
    }
    if (config.authMode === 'supabase' && !config.supabasePublishableKey) {
      problems.push('AUTH_MODE=supabase in production requires SUPABASE_PUBLISHABLE_KEY (server-side only for isolated user auth calls).');
    }
  }
  if (config.authMode === 'supabase') {
    if (!config.supabaseMode) {
      problems.push('AUTH_MODE=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
    }
    if (!config.supabasePublishableKey) {
      problems.push('AUTH_MODE=supabase requires SUPABASE_PUBLISHABLE_KEY for request-scoped signIn/signUp/verifyOtp calls.');
    }
    if (config.supabasePublishableKey && config.supabasePublishableKey.startsWith('sb_secret_')) {
      problems.push('SUPABASE_PUBLISHABLE_KEY must be the public/publishable key, not a secret (sb_secret_...) key.');
    }
    if (config.supabaseServiceKey && config.supabaseServiceKey.startsWith('sb_publishable_')) {
      problems.push('SUPABASE_SERVICE_ROLE_KEY must be the secret key, not a publishable key.');
    }
  }
  return problems;
}
