// Starts throwaway backends in local SQLite mode (never touching backend/data/smart-elderly.db
// or the live Supabase project) and runs all test suites:
//   - legacy server (AUTH_MODE=legacy): api, security, admin (verifies rollback parity)
//   - legacy email server (AUTH_MODE=legacy + mocked Resend): password-reset-test
//   - provider server (AUTH_MODE=local): auth-migration-test + supabase-auth-adapter-test
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 4100 + Math.floor(Math.random() * 250);
const resetPort = port + 250;
const localAuthPort = port + 500;
const dbFile = path.join(os.tmpdir(), `careconnect-test-${process.pid}.db`);
const resetDbFile = path.join(os.tmpdir(), `careconnect-reset-test-${process.pid}.db`);
const localAuthDbFile = path.join(os.tmpdir(), `careconnect-local-auth-test-${process.pid}.db`);
const emailLogFile = path.join(os.tmpdir(), `careconnect-email-log-${process.pid}.jsonl`);
const otpLogFile = path.join(os.tmpdir(), `careconnect-otp-log-${process.pid}.jsonl`);
const resetServerLogFile = path.join(os.tmpdir(), `careconnect-reset-server-${process.pid}.log`);
const localAuthLogFile = path.join(os.tmpdir(), `careconnect-local-auth-server-${process.pid}.log`);
const secret = crypto.randomBytes(48).toString('hex');
const base = `http://127.0.0.1:${port}`;
const resetBase = `http://127.0.0.1:${resetPort}`;
const localAuthBase = `http://127.0.0.1:${localAuthPort}`;
const preloadUrl = pathToFileURL(path.join(root, 'tests', 'mock-resend-preload.mjs')).href;

// cwd is the temp dir so dotenv does not load backend/.env (the env below fully defines the server).
function startServer(p, dbPath, extraEnv = {}, nodeArgs = [], logFile = null) {
  let log = '';
  const child = spawn(process.execPath, [...nodeArgs, path.join(root, 'backend', 'src', 'server.js')], {
    cwd: os.tmpdir(),
    env: {
      ...process.env,
      PORT: String(p),
      SQLITE_PATH: dbPath,
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      SUPABASE_PUBLISHABLE_KEY: '',
      JWT_SECRET: secret,
      NODE_ENV: 'test',
      AUTH_MODE: 'legacy',
      RESEND_API_KEY: '',
      EMAIL_FROM: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const append = d => { log += d; if (logFile) fs.appendFileSync(logFile, d); };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  return { child, getLog: () => log };
}

// Default wait is 15 s; set TEST_SERVER_START_TIMEOUT_MS on slow disks (fresh SQLite files are created per run).
const startTries = Math.max(60, Math.ceil((Number(process.env.TEST_SERVER_START_TIMEOUT_MS) || 15000) / 250));
async function waitForHealth(url, srv) {
  for (let i = 0; i < startTries; i++) {
    try { const r = await fetch(`${url}/api/health`); if (r.ok) return; } catch {}
    if (srv.child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Test server did not start (${url}):\n${srv.getLog()}`);
}
function run(file, extraEnv = {}) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, [path.join(root, 'tests', file)], {
      env: { ...process.env, API_BASE: base, TEST_JWT_SECRET: secret, ...extraEnv },
      stdio: 'inherit',
    });
    p.on('exit', code => resolve(code ?? 1));
  });
}

const server = startServer(port, dbFile);
const resetServer = startServer(
  resetPort,
  resetDbFile,
  {
    RESEND_API_KEY: 're_test_mock_key',
    EMAIL_FROM: 'Smart Elderly Care <no-reply@example.test>',
    TEST_EMAIL_LOG: emailLogFile,
    // Lets password-reset-test simulate several people on different IPs (X-Forwarded-For).
    TRUST_PROXY: '1',
  },
  ['--import', preloadUrl],
  resetServerLogFile
);
const localAuthServer = startServer(
  localAuthPort,
  localAuthDbFile,
  {
    AUTH_MODE: 'local',
    TEST_AUTH_OTP_LOG: otpLogFile,
  },
  [],
  localAuthLogFile
);

let code = 1;
try {
  await Promise.all([
    waitForHealth(base, server),
    waitForHealth(resetBase, resetServer),
    waitForHealth(localAuthBase, localAuthServer),
  ]);
  console.log(`Test server: ${base} (local SQLite, temp database)\n\n=== API tests (legacy rollback parity) ===`);
  const a = await run('api-test.mjs');
  console.log('\n=== Security tests (legacy rollback parity) ===');
  const s = await run('security-test.mjs');
  console.log('\n=== Admin / user management tests (legacy rollback parity) ===');
  const m = await run('admin-test.mjs');
  console.log('\n=== Complaint management tests ===');
  const cmp = await run('complaints-test.mjs');
  console.log('\n=== Emergency & notification tests (Stage F) ===');
  const emg = await run('emergency-notifications-test.mjs');
  console.log('\n=== Analytics & reporting tests (Stage G) ===');
  const rep = await run('analytics-reports-test.mjs');
  console.log('\n=== Coordinator dashboard, creation & RBAC tests ===');
  const crd = await run('coordinator-test.mjs');
  console.log('\n=== Profile picture tests ===');
  const av = await run('avatar-test.mjs', { TEST_SQLITE_PATH: dbFile });
  console.log('\n=== Password reset (legacy Resend email) tests ===');
  const pr = await run('password-reset-test.mjs', {
    API_BASE: resetBase,
    UNCONFIGURED_API_BASE: base,
    TEST_EMAIL_LOG: emailLogFile,
    TEST_SQLITE_PATH: resetDbFile,
    TEST_SERVER_LOG: resetServerLogFile,
  });
  console.log('\n=== Stage H: registration approvals, transport scheduling, appointment reminders ===');
  const sh = await run('stage-h-test.mjs', { API_BASE: resetBase, TEST_EMAIL_LOG: emailLogFile });
  console.log('\n=== Stage H.1: elderly/family appointments, Coordinator label, transport caregiver assignment ===');
  const sh1 = await run('stage-h1-test.mjs', { API_BASE: resetBase });
  console.log('\n=== Audit fixes: authorization, data rules, error handling ===');
  const af = await run('audit-fixes-test.mjs', { API_BASE: resetBase });
  console.log('\n=== Supabase Auth adapter & config matrix tests ===');
  const sa = await run('supabase-auth-adapter-test.mjs');
  console.log('\n=== Auth migration (AUTH_MODE=local provider) tests ===');
  const am = await run('auth-migration-test.mjs', {
    API_BASE: localAuthBase,
    TEST_AUTH_OTP_LOG: otpLogFile,
    TEST_SQLITE_PATH: localAuthDbFile,
    TEST_SERVER_LOG: localAuthLogFile,
  });
  console.log('\n=== 3-step password reset (legacy + provider) tests ===');
  const r3 = await run('reset-3step-test.mjs', {
    API_BASE: resetBase,
    TEST_EMAIL_LOG: emailLogFile,
    TEST_SQLITE_PATH: resetDbFile,
    LOCAL_API_BASE: localAuthBase,
    TEST_AUTH_OTP_LOG: otpLogFile,
  });
  code = a || s || m || cmp || emg || rep || crd || av || pr || sh || sh1 || af || sa || am || r3;
  console.log(`\nOverall: ${code ? 'FAILED' : 'ALL PASSED'}`);
} catch (e) { console.error(e.message); }
finally {
  server.child.kill();
  resetServer.child.kill();
  localAuthServer.child.kill();
  await new Promise(r => setTimeout(r, 300));
  for (const f of [
    dbFile, `${dbFile}-wal`, `${dbFile}-shm`,
    resetDbFile, `${resetDbFile}-wal`, `${resetDbFile}-shm`,
    localAuthDbFile, `${localAuthDbFile}-wal`, `${localAuthDbFile}-shm`,
    emailLogFile, otpLogFile, resetServerLogFile, localAuthLogFile,
  ]) {
    try { fs.rmSync(f, { force: true }); } catch {}
  }
  for (const d of [dbFile, resetDbFile, localAuthDbFile]) {
    try { fs.rmSync(`${d}-avatars`, { recursive: true, force: true }); } catch {}
  }
}
process.exit(code);
