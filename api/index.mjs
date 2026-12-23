// Vercel entry point (.mjs: the repo root package.json is CommonJS): serves every /api/* request with the same Express app that
// `npm run dev` / `npm start` run locally (see vercel.json rewrites).
import app from '../backend/src/app.js';
import { configProblems } from '../backend/src/config.js';
import { checkDatabase } from '../backend/src/db.js';
import { logger } from '../backend/src/logger.js';

// Locally the server refuses to start on bad configuration. A serverless function cannot do
// that, so the same checks run once per instance and every request gets a clear 503 until the
// configuration is fixed. Details go to the Vercel runtime logs, never to the browser.
let ready = null;
function startupCheck() {
  if (!ready) {
    const problems = configProblems();
    ready = problems.length
      ? Promise.reject(new Error(`Configuration error:\n - ${problems.join('\n - ')}`))
      : checkDatabase();
    ready.catch((e) => {
      logger.error(`Startup check failed: ${e.message}`);
      ready = null; // re-check on the next request (e.g. after a temporary database outage)
    });
  }
  return ready;
}

export default async function handler(req, res) {
  try {
    await startupCheck();
  } catch {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'The server is not configured correctly. Check the environment variables in Vercel and the function logs.' }));
    return;
  }
  return app(req, res);
}
