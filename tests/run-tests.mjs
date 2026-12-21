// Starts a throwaway backend in local SQLite demo mode (temporary database file, demo seed,
// random JWT secret), runs the API and security test suites against it, then cleans up.
// Never touches backend/data/smart-elderly.db or the Supabase project.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 4100 + Math.floor(Math.random() * 800);
const dbFile = path.join(os.tmpdir(), `careconnect-test-${process.pid}.db`);
const secret = crypto.randomBytes(48).toString('hex');
const base = `http://127.0.0.1:${port}`;

// cwd is the temp dir so dotenv does not load backend/.env (the env below fully defines the server).
const server = spawn(process.execPath, [path.join(root, 'backend', 'src', 'server.js')], {
  cwd: os.tmpdir(),
  env: { ...process.env, PORT: String(port), SQLITE_PATH: dbFile, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', JWT_SECRET: secret, NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; server.stdout.on('data', d => log += d); server.stderr.on('data', d => log += d);

async function waitForHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) return; } catch {}
    if (server.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Test server did not start:\n${log}`);
}
function run(file) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, [path.join(root, 'tests', file)], { env: { ...process.env, API_BASE: base, TEST_JWT_SECRET: secret }, stdio: 'inherit' });
    p.on('exit', code => resolve(code ?? 1));
  });
}
let code = 1;
try {
  await waitForHealth();
  console.log(`Test server: ${base} (local SQLite, temp database)\n\n=== API tests ===`);
  const a = await run('api-test.mjs');
  console.log('\n=== Security tests ===');
  const s = await run('security-test.mjs');
  console.log('\n=== Admin / user management tests ===');
  const m = await run('admin-test.mjs');
  code = a || s || m;
  console.log(`\nOverall: ${code ? 'FAILED' : 'ALL PASSED'}`);
} catch (e) { console.error(e.message); }
finally {
  server.kill();
  await new Promise(r => setTimeout(r, 300));
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) try { fs.rmSync(f, { force: true }); } catch {}
}
process.exit(code);
