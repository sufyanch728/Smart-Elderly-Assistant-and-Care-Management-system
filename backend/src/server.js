import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { DB_MODE, checkDatabase, seedIfEmpty } from './db.js';
import { config, configProblems } from './config.js';
import { csrfGuard } from './shared.js';
import { logger } from './logger.js';
import { getEmailServiceStatus } from './notificationService.js';
import auth from './modules/auth.js';
import profiles from './modules/profiles.js';
import requests from './modules/requests.js';
import tasks from './modules/tasks.js';
import medications from './modules/medications.js';
import appointments from './modules/appointments.js';
import emergency from './modules/emergency.js';
import transport from './modules/transport.js';
import notifications from './modules/notifications.js';
import reports from './modules/reports.js';
import complaints from './modules/complaints.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STARTED_AT = Date.now();

// Fail fast on unsafe configuration or an unreachable/misconfigured database.
const fatal = (msg) => {
  logger.error(msg);
  setTimeout(() => process.exit(1), 100);
  return new Promise(() => {});
};
const problems = configProblems();
if (problems.length) await fatal(`Configuration error:\n - ${problems.join('\n - ')}`);
if (config.jwtSecretGenerated) {
  logger.warn('JWT_SECRET is not set: using a random secret for this run (local demo mode). Sessions end when the server restarts.');
}
try {
  await checkDatabase();
} catch (e) {
  await fatal(`Database check failed (${DB_MODE}): ${e.message}`);
}

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);

// Request ID + structured timing log (never logs bodies, cookies, or secrets)
app.use((req, res, next) => {
  const reqId = req.headers['x-request-id'] && String(req.headers['x-request-id']).length <= 64
    ? String(req.headers['x-request-id'])
    : crypto.randomUUID().slice(0, 12);
  res.setHeader('X-Request-Id', reqId);
  const start = Date.now();
  res.on('finish', () => {
    if (req.path === '/api/health') return;
    if (res.statusCode >= 400 || config.isProd) {
      logger.info('http_request', {
        reqId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - start,
      });
    }
  });
  next();
});

// Hardened security headers
app.use((req, res, next) => {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=()',
  };
  if (config.cookieSecure || config.isProd) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  res.set(headers);
  next();
});

// CORS is off unless CORS_ORIGIN names explicit allowed origins.
if (config.corsOrigins.length) app.use(cors({ origin: config.corsOrigins, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', csrfGuard);

// Health & readiness probes (never expose secrets or credentials)
app.get('/api/health', async (req, res) => {
  try {
    await checkDatabase();
    res.json({
      status: 'ok',
      service: 'Smart Elderly API',
      database_mode: DB_MODE,
      database_connected: true,
      email_configured: getEmailServiceStatus().configured,
      uptime_seconds: Math.floor((Date.now() - STARTED_AT) / 1000),
      time: new Date().toISOString(),
    });
  } catch (e) {
    logger.error('Health check failed', { error: e.message });
    res.status(503).json({
      status: 'error',
      service: 'Smart Elderly API',
      database_mode: DB_MODE,
      database_connected: false,
      error: config.isProd ? 'Database unavailable' : e.message,
      time: new Date().toISOString(),
    });
  }
});

app.get('/api/health/ready', async (req, res) => {
  try {
    await checkDatabase();
    res.json({ ready: true });
  } catch {
    res.status(503).json({ ready: false });
  }
});

app.use('/api/auth', auth);
app.use('/api', profiles);
app.use('/api', requests);
app.use('/api', tasks);
app.use('/api', medications);
app.use('/api', appointments);
app.use('/api', emergency);
app.use('/api', transport);
app.use('/api', notifications);
app.use('/api', reports);
app.use('/api', complaints);
app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found' }));

// Optional single-container static frontend serving (used by Docker production image).
const serveFrontend = process.env.SERVE_FRONTEND === 'true';
const distDir = path.resolve(__dirname, '..', '..', 'frontend', 'dist');
if (serveFrontend && fs.existsSync(distDir)) {
  app.use(express.static(distDir, {
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store');
      // Vite build output in /assets has a content hash in every file name, so a changed file
      // always gets a new URL: these can be cached for a year without serving stale code.
      else if (/[\\/]assets[\\/][^\\/]+-[\w-]{8}\.\w+$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.use((req, res) => res.status(404).json({ error: 'API route not found' }));
}

app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
  logger.error('Unhandled server error', {
    reqId: res.getHeader('X-Request-Id'),
    method: req.method,
    path: req.path,
    error: err?.message || 'Unknown error',
  });
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || '127.0.0.1';
await seedIfEmpty();
const server = app.listen(port, host, () => {
  logger.info(`Smart Elderly API running at http://${host}:${port}`, {
    database: DB_MODE,
    auth_mode: config.authMode,
    node_env: process.env.NODE_ENV || 'development',
    serve_frontend: serveFrontend && fs.existsSync(distDir),
  });
});

// Graceful shutdown
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    logger.info(`Received ${sig}, shutting down gracefully`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  });
}
