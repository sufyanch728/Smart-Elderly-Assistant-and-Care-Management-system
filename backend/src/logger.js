// Structured server logger with automatic secret/PII scrubbing.
// Never logs passwords, tokens, OTPs, reset codes, cookies, API keys, or authorization headers.
import { config } from './config.js';

const SENSITIVE_KEYS = /pass|token|secret|code|otp|key|hash|authorization|cookie|smtp|resend|credential/i;

export function scrubMeta(value, depth = 0) {
  if (depth > 4) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 500 ? value.slice(0, 500) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => scrubMeta(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEYS.test(k) ? '[REDACTED]' : scrubMeta(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function emit(level, message, meta) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: String(message),
    ...(meta !== undefined ? { meta: scrubMeta(meta) } : {}),
  };
  const line = config.isProd
    ? JSON.stringify(entry)
    : `[${entry.ts}] ${level.toUpperCase()} ${entry.msg}${meta !== undefined ? ' ' + JSON.stringify(entry.meta) : ''}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (msg, meta) => emit('info', msg, meta),
  warn: (msg, meta) => emit('warn', msg, meta),
  error: (msg, meta) => emit('error', msg, meta),
};

export default logger;
