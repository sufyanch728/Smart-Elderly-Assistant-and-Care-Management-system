// Central runtime configuration, read from environment variables (backend/.env).
// No secrets are hardcoded here.
import crypto from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';
const supabaseMode = !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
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
  jwtSecret,
  jwtSecretGenerated,
  sessionHours: Number(env.SESSION_HOURS || 12),
  cookieName: 'se_session',
  // Secure cookies need HTTPS. Default: on in production, off for http://127.0.0.1 development.
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
  // Only needed if the frontend is served from a different origin than the API.
  corsOrigins: (env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean),
  trustProxy,
};

export function configProblems() {
  const problems = [];
  if (!isStrongSecret(config.jwtSecret)) {
    problems.push('JWT_SECRET must be a random string of at least 32 characters (not the demo value). ' +
      'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
  }
  if (!(config.sessionHours > 0 && config.sessionHours <= 168)) problems.push('SESSION_HOURS must be between 1 and 168.');
  return problems;
}
