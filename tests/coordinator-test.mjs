// Coordinator role, dashboard routing, navigation visibility, creation/promotion,
// public registration restriction, and session revocation tests.
// Runs against throwaway local SQLite backend via `npm test`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.API_BASE || 'http://127.0.0.1:4000';
const CSRF = { 'X-Requested-With': 'CareConnect' };
let pass = 0, fail = 0;

function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.error('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)); }
}

class Client {
  constructor() { this.cookie = ''; this.user = null; }
  async call(urlPath, method = 'GET', body) {
    const res = await fetch(base + urlPath, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...CSRF,
        ...(this.cookie ? { Cookie: this.cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) {
      const nv = c.split(';')[0];
      this.cookie = nv.endsWith('=') ? '' : nv;
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, text };
  }
  async login(email, password) {
    const r = await this.call('/api/auth/login', 'POST', { email, password });
    this.user = r.data?.user || null;
    return r;
  }
}

const uniq = Date.now().toString(36);
const anon = new Client();
const admin = new Client();
const coord = new Client();
const caregiver = new Client();
const family = new Client();
const elderly = new Client();

// 1. Coordinator login (alongside existing roles)
const coordLogin = await coord.login('coordinator@demo.local', 'coordinator123');
check('coordinator login succeeds with role=coordinator', coordLogin.status === 200 && coord.user?.role === 'coordinator');
await admin.login('admin@demo.local', 'admin123');
await caregiver.login('caregiver@demo.local', 'caregiver123');
await family.login('family@demo.local', 'family123');
await elderly.login('elderly@demo.local', 'elderly123');

// 2 & 3. Frontend routing, navigation visibility, and role-dropdown structural checks
const appSrc = fs.readFileSync(path.join(root, 'frontend', 'src', 'App.jsx'), 'utf8');
const adminSrc = fs.readFileSync(path.join(root, 'frontend', 'src', 'admin.jsx'), 'utf8');
const authPageSrc = fs.readFileSync(path.join(root, 'frontend', 'src', 'components', 'AuthPage.jsx'), 'utf8');
const coordDashSrc = fs.readFileSync(path.join(root, 'frontend', 'src', 'components', 'dashboards', 'CoordinatorDashboard.jsx'), 'utf8');

check('App.jsx routes role=coordinator to CoordinatorDashboard',
  /user\.role==='coordinator'\?<CoordinatorDashboard\s+user=\{user\}\s+go=\{go\}\/>/.test(appSrc));
check('App.jsx loads CoordinatorDashboard chunk for coordinator role',
  /coordinator:chunk\(\(\)=>import\('\.\/components\/dashboards\/CoordinatorDashboard\.jsx'\)\)/.test(appSrc) &&
  /coordinator:\['coordinator',/.test(appSrc));
check('Coordinator nav includes dashboard, requests, tasks, emergency, complaints, analytics, reports',
  ['dashboard', 'requests', 'tasks', 'emergency', 'complaints', 'analytics', 'admin'].every((id) =>
    new RegExp(`id:'${id}'[^\\n]*'coordinator'`).test(appSrc)
  ));
// Stage H: coordinators open Users & Approvals (read-only list + caregiver approvals); audit log stays admin-only.
check('Coordinator nav shows Users & Approvals but hides the admin-only audit page',
  /id:'users'[^\n]*roles:\['admin','coordinator'\]/.test(appSrc) &&
  /id:'audit'[^\n]*roles:\['admin'\]/.test(appSrc));
const mobileTabsSection = (appSrc.match(/const mobileTabsByRole=\{[\s\S]*?\n  \};/) || [''])[0];
const coordMobileTabsBlock = (mobileTabsSection.match(/coordinator:\[[\s\S]*?\],/) || [''])[0];
check('Coordinator mobile tabs replace Users with Emergency Alerts',
  Boolean(coordMobileTabsBlock) &&
  !coordMobileTabsBlock.includes("id:'users'") &&
  coordMobileTabsBlock.includes("id:'emergency'"));
check('Admin UI hides Settings section from coordinators',
  /user\.role==='admin'&&<section className="card space-y-4">/.test(appSrc));
check('CoordinatorDashboard exports named and default component without linking to admin-only users page',
  coordDashSrc.includes('export function CoordinatorDashboard') &&
  coordDashSrc.includes('export default CoordinatorDashboard') &&
  !coordDashSrc.includes("go('users')"));
check('Admin CreateUser and UserDetail dropdowns include coordinator',
  /const ROLES=\['admin','coordinator','caregiver','family','elderly'\]/.test(adminSrc) &&
  adminSrc.includes("ROLES.map(r=>({value:r,label:ROLE_LABEL[r]}))"));
// Stage H: coordinators may self-register; the account stays pending until an admin approves it.
check('Public AuthPage registration offers coordinator (pending admin approval)',
  /value:\s*'coordinator'/.test(authPageSrc) && /approved by an administrator/.test(authPageSrc));

// 4. Coordinator dashboard API access (requests, tasks, caregivers, emergency, transport, complaints, reports)
const [reqs, tasks, cgs, emg, trips, cmp, cmpAnalytics, repSummary, repAnalytics] = await Promise.all([
  coord.call('/api/requests'),
  coord.call('/api/tasks'),
  coord.call('/api/caregivers'),
  coord.call('/api/emergency'),
  coord.call('/api/transport'),
  coord.call('/api/complaints'),
  coord.call('/api/complaints/analytics'),
  coord.call('/api/reports/summary'),
  coord.call('/api/reports/analytics?range=30d'),
]);
check('coordinator can load requests', reqs.status === 200 && Array.isArray(reqs.data?.requests));
check('coordinator can load tasks', tasks.status === 200 && Array.isArray(tasks.data?.tasks));
check('coordinator can load caregivers', cgs.status === 200 && Array.isArray(cgs.data?.caregivers));
check('coordinator can load emergency alerts', emg.status === 200 && Array.isArray(emg.data?.alerts));
check('coordinator can load transport trips', trips.status === 200 && Array.isArray(trips.data?.trips));
check('coordinator can access complaints and analytics', cmp.status === 200 && cmpAnalytics.status === 200);
check('coordinator can access operational reports & analytics', repSummary.status === 200 && repAnalytics.status === 200);

// Request assignment works for coordinator
const pid = (await elderly.call('/api/profiles')).data.profiles[0].id;
const newReq = await elderly.call('/api/requests', 'POST', { elderly_id: pid, category: 'Shopping', description: 'Coordinator test assignment', priority: 'high' });
const approvedCg = cgs.data.caregivers.find((c) => c.status === 'approved');
const assigned = await coord.call(`/api/requests/${newReq.data.request.id}/assign`, 'POST', { caregiver_id: approvedCg.id });
check('coordinator can assign request to approved caregiver', assigned.status === 200 && assigned.data?.request?.status === 'Assigned');

// 5. Admin creating a coordinator
const coordEmail = `coord-create-${uniq}@test.local`;
const createdCoord = await admin.call('/api/auth/users', 'POST', { name: 'Created Coordinator', email: coordEmail, phone: '0300-8888888', role: 'coordinator' });
check('admin creates coordinator account (201)', createdCoord.status === 201 && createdCoord.data?.user?.role === 'coordinator', createdCoord.text);
const setPw = await anon.call('/api/auth/reset-password', 'POST', { email: coordEmail, reset_code: createdCoord.data.setup_code, password: 'CoordPassword123!' });
check('newly created coordinator sets password via setup code', setPw.status === 200);
const newCoordClient = new Client();
const newCoordLogin = await newCoordClient.login(coordEmail, 'CoordPassword123!');
check('newly created coordinator logs in as coordinator', newCoordLogin.status === 200 && newCoordClient.user?.role === 'coordinator');

// 6 & 10. Admin promoting an existing user to coordinator + session revocation (token_version++)
const promoEmail = `promote-me-${uniq}@test.local`;
const regFam = await anon.call('/api/auth/register', 'POST', { name: 'Promote Target', email: promoEmail, password: 'FamilyPassword123!', role: 'family' });
check('setup: register family user for promotion', regFam.status === 201);
const targetClient = new Client();
await targetClient.login(promoEmail, 'FamilyPassword123!');
check('pre-promotion session works with role=family', (await targetClient.call('/api/auth/me')).data?.user?.role === 'family');

const promoted = await admin.call(`/api/auth/users/${targetClient.user.id}`, 'PATCH', { role: 'coordinator' });
check('admin promotes existing user to coordinator', promoted.status === 200 && promoted.data?.user?.role === 'coordinator');
check('role change revokes previous session immediately (401)', (await targetClient.call('/api/auth/me')).status === 401);

const reLogin = await targetClient.login(promoEmail, 'FamilyPassword123!');
check('promoted user logs in again with coordinator role and access', reLogin.status === 200 && targetClient.user?.role === 'coordinator' && (await targetClient.call('/api/requests')).status === 200);

// 7. Coordinator cannot access admin-only routes
check('coordinator cannot create users (403)', (await coord.call('/api/auth/users', 'POST', { name: 'Nope', email: `nope-${uniq}@t.local`, role: 'family' })).status === 403);
check('coordinator cannot edit user roles (403)', (await coord.call(`/api/auth/users/${family.user.id}`, 'PATCH', { role: 'coordinator' })).status === 403);
check('coordinator cannot issue reset codes (403)', (await coord.call(`/api/auth/users/${admin.user.id}/reset-code`, 'POST')).status === 403);
check('coordinator cannot change settings (403)', (await coord.call('/api/settings', 'PUT', { system_name: 'Hacked' })).status === 403);
check('coordinator cannot create service categories (403)', (await coord.call('/api/categories', 'POST', { name: 'Blocked' })).status === 403);
check('coordinator cannot create complaint categories (403)', (await coord.call('/api/complaint-categories', 'POST', { name: 'Blocked' })).status === 403);
check('coordinator cannot create escalation rules (403)', (await coord.call('/api/emergency/escalation-rules', 'POST', { name: 'Blocked', unacknowledged_minutes: 5, escalate_to_role: 'admin' })).status === 403);
check('coordinator cannot export admin-only users directory (403)', (await coord.call('/api/reports/exports/csv?type=users')).status === 403);

// 8. Caregiver cannot access coordinator routes
check('caregiver cannot assign requests (403)', (await caregiver.call(`/api/requests/${newReq.data.request.id}/assign`, 'POST', { caregiver_id: approvedCg.id })).status === 403);
check('caregiver cannot run reminder scheduler (403)', (await caregiver.call('/api/scheduler/run', 'POST')).status === 403);
check('caregiver cannot view complaints (403)', (await caregiver.call('/api/complaints')).status === 403);
check('caregiver cannot view complaint analytics (403)', (await caregiver.call('/api/complaints/analytics')).status === 403);
check('caregiver cannot view emergency analytics (403)', (await caregiver.call('/api/emergency/analytics')).status === 403);
check('caregiver cannot view operational analytics (403)', (await caregiver.call('/api/reports/analytics')).status === 403);
check('caregiver cannot list users (403)', (await caregiver.call('/api/auth/users')).status === 403);
check('caregiver cannot read audit logs (403)', (await caregiver.call('/api/audit-logs')).status === 403);

// 9. Public coordinator registration is accepted but stays pending until an admin approves it
const pubCoord = await anon.call('/api/auth/register', 'POST', { name: 'Public Coord', email: `pub-coord-${uniq}@test.local`, password: 'StrongPassword123!', role: 'coordinator' });
check('public coordinator registration is pending approval (201)', pubCoord.status === 201 && pubCoord.data.user?.status === 'pending_approval', pubCoord.text);
check('pending coordinator cannot sign in (403)', (await anon.call('/api/auth/login', 'POST', { email: `pub-coord-${uniq}@test.local`, password: 'StrongPassword123!' })).status === 403);

console.log(`\nCOORDINATOR TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
