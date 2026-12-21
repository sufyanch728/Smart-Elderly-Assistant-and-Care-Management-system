import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { DB_MODE, checkDatabase, seedIfEmpty } from './db.js';
import { config, configProblems } from './config.js';
import { csrfGuard } from './shared.js';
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

// Fail fast on unsafe configuration or an unreachable/misconfigured database.
// (Exit after a short delay so open network handles close cleanly on Windows.)
const fatal = msg => { console.error(msg); setTimeout(() => process.exit(1), 100); return new Promise(() => {}); };
const problems = configProblems();
if (problems.length) await fatal(`Configuration error:\n - ${problems.join('\n - ')}`);
if (config.jwtSecretGenerated) console.warn('JWT_SECRET is not set: using a random secret for this run (local demo mode). Sessions end when the server restarts.');
try { await checkDatabase(); }
catch (e) { await fatal(`Database check failed (${DB_MODE}): ${e.message}`); }

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use((req,res,next)=>{ res.set({ 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer', 'Cache-Control':'no-store', 'Cross-Origin-Resource-Policy':'same-origin' }); next(); });
// The frontend reaches the API on the same origin (Vite proxy / reverse proxy), so CORS is off
// unless CORS_ORIGIN names the allowed frontend origin(s).
if (config.corsOrigins.length) app.use(cors({ origin: config.corsOrigins, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', csrfGuard);
app.get('/api/health', async (req,res)=>{
  try { await checkDatabase(); res.json({ status:'ok', service:'Smart Elderly API', database_mode: DB_MODE, database_connected: true, time:new Date().toISOString() }); }
  catch (e) { console.error('Health check failed:', e.message); res.status(503).json({ status:'error', service:'Smart Elderly API', database_mode: DB_MODE, database_connected: false, error: config.isProd ? 'Database unavailable' : e.message, time:new Date().toISOString() }); }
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
app.use((req,res)=>res.status(404).json({ error:'API route not found' }));
app.use((err,req,res,next)=>{
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error:'Invalid JSON body' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error:'Request body too large' });
  console.error(err);
  res.status(500).json({ error:'Something went wrong on the server. Please try again.' });
});

const port = Number(process.env.PORT || 4000);
await seedIfEmpty();
app.listen(port, '127.0.0.1', ()=>console.log(`Smart Elderly API running at http://127.0.0.1:${port} (database: ${DB_MODE})`));
