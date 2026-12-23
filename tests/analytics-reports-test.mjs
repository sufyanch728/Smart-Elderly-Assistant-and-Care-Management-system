// Stage G automated tests: Analytics, Care Quality, CSV/PDF/XLSX Exports & Reporting History.
const BASE = process.env.API_BASE || 'http://127.0.0.1:4000';
const CSRF = { 'X-Requested-With': 'CareConnect' };
let pass = 0, fail = 0;

const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('PASS', name); }
  else { fail++; console.error('FAIL', name, typeof detail === 'string' ? detail : JSON.stringify(detail)); }
};

function makeClient() {
  let cookie = '';
  const call = async (method, urlPath, body) => {
    const res = await fetch(BASE + urlPath, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...CSRF,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) {
      const nv = c.split(';')[0];
      cookie = nv.endsWith('=') ? '' : nv;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, buf, headers: res.headers };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b),
    async login(email, password) {
      const r = await call('POST', '/api/auth/login', { email, password });
      if (r.status !== 200) throw new Error(`Login failed for ${email}: ${r.status} ${r.text}`);
      return r.json.user;
    },
  };
}

const elderly = makeClient();
const family = makeClient();
const caregiver = makeClient();
const coord = makeClient();
const admin = makeClient();

await elderly.login('elderly@demo.local', 'elderly123');
await family.login('family@demo.local', 'family123');
await caregiver.login('caregiver@demo.local', 'caregiver123');
await coord.login('coordinator@demo.local', 'coordinator123');
await admin.login('admin@demo.local', 'admin123');

// 1. Authorization: analytics restricted to admin & coordinator
check('elderly blocked from /reports/analytics (403)', (await elderly.get('/api/reports/analytics')).status === 403);
check('family blocked from /reports/analytics (403)', (await family.get('/api/reports/analytics')).status === 403);
check('caregiver blocked from /reports/analytics (403)', (await caregiver.get('/api/reports/analytics')).status === 403);

// 2. Date range & filter support
const a30 = await admin.get('/api/reports/analytics?range=30d');
check('admin gets 30d analytics from real DB', a30.status === 200 && a30.json.analytics.users.total >= 5 && a30.json.analytics.trends.length === 30);
check('care quality includes non-clinical disclaimer', /do not constitute clinical/i.test(a30.json.analytics.care_quality.disclaimer));

const a7 = await coord.get('/api/reports/analytics?range=7d');
check('coordinator gets 7d analytics', a7.status === 200 && a7.json.analytics.trends.length === 7);

const aCustom = await admin.get('/api/reports/analytics?range=custom&date_from=2026-01-01&date_to=2026-12-31&role=caregiver');
check('custom range and role filter work', aCustom.status === 200 && aCustom.json.analytics.filters.role === 'caregiver' && aCustom.json.analytics.users.by_role.admin === 0);

// 3. Export RBAC enforcement
check('elderly blocked from CSV export (403)', (await elderly.get('/api/reports/exports/csv?type=care_operations')).status === 403);
check('caregiver blocked from PDF export (403)', (await caregiver.get('/api/reports/exports/pdf?type=care_operations')).status === 403);
check('coordinator blocked from admin-only users export (403)', (await coord.get('/api/reports/exports/csv?type=users')).status === 403);

// 4. Valid CSV export + no password hashes
const usersCsv = await admin.get('/api/reports/exports/csv?type=users');
check('admin exports users CSV without sensitive fields', usersCsv.status === 200 && /text\/csv/i.test(usersCsv.headers.get('content-type') || '') && usersCsv.text.includes('Email') && !/password_hash|\$2[aby]\$/i.test(usersCsv.text));

// 5. Valid PDF export (%PDF-1.4 header)
const opsPdf = await coord.get('/api/reports/exports/pdf?type=care_operations&range=90d');
check('coordinator exports valid PDF', opsPdf.status === 200 && opsPdf.headers.get('content-type') === 'application/pdf' && opsPdf.buf.subarray(0, 8).toString('utf8').startsWith('%PDF-1.4'));

// 6. Valid XLSX export (PK zip magic bytes)
const monthlyXlsx = await admin.get('/api/reports/exports/xlsx?type=monthly_summary');
check('admin exports valid XLSX zip archive', monthlyXlsx.status === 200 && /spreadsheetml/.test(monthlyXlsx.headers.get('content-type') || '') && monthlyXlsx.buf[0] === 0x50 && monthlyXlsx.buf[1] === 0x4b);

// 7. Invalid format & report type rejected
check('invalid export format rejected (400)', (await admin.get('/api/reports/exports/exe?type=users')).status === 400);
check('invalid report type rejected (400)', (await admin.get('/api/reports/exports/csv?type=secrets')).status === 400);

// 8. Formula injection safety in CSV export
const pid = (await elderly.get('/api/profiles')).json.profiles[0].id;
await elderly.post('/api/requests', { elderly_id: pid, category: 'Shopping', description: '=CMD|calc!A0', priority: 'normal' });
const safeCsv = await coord.get('/api/reports/exports/csv?type=care_operations&range=7d');
check('CSV export neutralizes formula injection', safeCsv.status === 200 && safeCsv.text.includes("'=CMD|calc!A0"));

// 9. Complaints export never exposes internal notes
const cmpCsv = await coord.get('/api/reports/exports/csv?type=complaints&range=90d');
check('complaints export excludes internal notes column', cmpCsv.status === 200 && !/internal_note/i.test(cmpCsv.text.split('\n')[0]));

// 10. Reporting history RBAC & tracking
check('non-staff blocked from report history (403)', (await family.get('/api/reports/history')).status === 403);
const adminHist = await admin.get('/api/reports/history');
check('admin sees all exports incl. admin_only users report', adminHist.status === 200 && adminHist.json.exports.some((e) => e.report_type === 'users'));
const coordHist = await coord.get('/api/reports/history');
check('coordinator history hides admin_only users export', coordHist.status === 200 && !coordHist.json.exports.some((e) => e.report_type === 'users'));

console.log(`\nANALYTICS & REPORTS TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
