import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_MODE, checkDatabase, seedIfEmpty } from './db.js';
import { config, configProblems } from './config.js';
import { logger } from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

// Imported only after the checks pass, exactly as before the app/server split.
const { default: app } = await import('./app.js');
const serveFrontend = process.env.SERVE_FRONTEND === 'true';
const distDir = path.resolve(__dirname, '..', '..', 'frontend', 'dist');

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
