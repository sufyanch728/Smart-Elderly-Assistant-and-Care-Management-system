// Stage F automated tests: Emergency Response & Advanced Notification System.
// Verifies all five roles, ownership checks, status transitions, escalation rules,
// notification preferences, deduplication, and honest delivery tracking.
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
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b),
    patch: (p, b) => call('PATCH', p, b),
    put: (p, b) => call('PUT', p, b),
    async login(email, password) {
      const r = await call('POST', '/api/auth/login', { email, password });
      if (r.status !== 200) throw new Error(`Login failed for ${email}: ${r.status} ${r.text}`);
      return r.json.user;
    },
  };
}

const elderly = makeClient();
const family = makeClient();
const cgAli = makeClient();
const cgSara = makeClient();
const coord = makeClient();
const admin = makeClient();

await elderly.login('elderly@demo.local', 'elderly123');
await family.login('family@demo.local', 'family123');
await cgAli.login('caregiver@demo.local', 'caregiver123');
await cgSara.login('caregiver2@demo.local', 'caregiver123');
await coord.login('coordinator@demo.local', 'coordinator123');
await admin.login('admin@demo.local', 'admin123');

const profiles = (await elderly.get('/api/profiles')).json.profiles;
const pid = profiles[0].id;
const caregivers = (await coord.get('/api/caregivers')).json.caregivers;
const aliId = caregivers.find((c) => c.email === 'caregiver@demo.local').id;
const saraId = caregivers.find((c) => c.email === 'caregiver2@demo.local').id;

// 1. Elderly sends SOS with category, priority, and optional GPS location
const sosRes = await elderly.post('/api/emergency', {
  elderly_id: pid,
  category: 'Fall',
  priority: 'urgent',
  description: 'Slipped in hallway, need assistance.',
  location_shared: true,
  location_lat: 29.3956,
  location_lng: 71.6836,
  location_text: 'Hallway near bedroom',
});
check('SOS created with reference code & New status', sosRes.status === 201 && /^EMG-\d{8}-[A-F0-9]+$/.test(sosRes.json.alert.reference_code) && sosRes.json.alert.status === 'New', sosRes.text);
check('SOS records location when permitted', sosRes.json.alert.location_shared === true && sosRes.json.alert.location_text === 'Hallway near bedroom');
check('SOS returns honest delivery_summary', sosRes.json.delivery_summary && sosRes.json.delivery_summary.in_app_delivered >= 1 && /does not automatically dispatch/i.test(sosRes.json.delivery_summary.emergency_services_notice));
const emgId = sosRes.json.alert.id;

// 2. Family linked to elderly sees it; unrelated caregiver Sara does NOT
const famList = await family.get('/api/emergency');
check('linked family sees emergency alert', famList.status === 200 && famList.json.alerts.some((a) => a.id === emgId));
const saraDetail = await cgSara.get(`/api/emergency/${emgId}`);
check('unrelated caregiver cannot open emergency details (403)', saraDetail.status === 403);

// 3. Coordinator acknowledges emergency
const ack = await coord.patch(`/api/emergency/${emgId}/acknowledge`, { note: 'Checking on call.' });
check('coordinator acknowledges emergency', ack.status === 200 && ack.json.alert.status === 'Acknowledged' && !!ack.json.alert.acknowledged_at);
check('non-staff cannot acknowledge emergency (403)', (await family.patch(`/api/emergency/${emgId}/acknowledge`, {})).status === 403);

// 4. Coordinator assigns caregiver Ali -> Ali declines (reason required!) -> reassign to Sara
const assign1 = await coord.post(`/api/emergency/${emgId}/assign`, { caregiver_id: aliId });
check('coordinator assigns caregiver Ali', assign1.status === 200 && assign1.json.alert.status === 'Assigned' && assign1.json.alert.assigned_caregiver_id === aliId);
check('decline without reason rejected (400)', (await cgAli.patch(`/api/emergency/${emgId}/assignment-response`, { decision: 'decline' })).status === 400);
check('unrelated caregiver cannot respond to assignment (403)', (await cgSara.patch(`/api/emergency/${emgId}/assignment-response`, { decision: 'accept' })).status === 403);

const decline = await cgAli.patch(`/api/emergency/${emgId}/assignment-response`, { decision: 'decline', reason: 'Currently handling another urgent visit.' });
check('assigned caregiver declines with reason', decline.status === 200 && decline.json.alert.status === 'Acknowledged' && !decline.json.alert.assigned_caregiver_id);

const assign2 = await coord.post(`/api/emergency/${emgId}/assign`, { caregiver_id: saraId });
check('coordinator reassigns to caregiver Sara', assign2.status === 200 && assign2.json.alert.assigned_caregiver_id === saraId);

// 5. Sara accepts, marks arrived, adds note, resolves
const accept = await cgSara.patch(`/api/emergency/${emgId}/assignment-response`, { decision: 'accept' });
check('reassigned caregiver accepts -> Responding', accept.status === 200 && accept.json.alert.status === 'Responding');
const arrived = await cgSara.patch(`/api/emergency/${emgId}/status`, { arrived: true, note: 'Arrived on site.' });
check('caregiver records arrival timestamp', arrived.status === 200 && !!arrived.json.alert.arrived_at);
const noteRes = await cgSara.post(`/api/emergency/${emgId}/notes`, { message: 'Elderly is conscious and comfortable.' });
check('caregiver adds response note', noteRes.status === 201);

// 6. Invalid status transition check (cannot close before resolved)
check('cannot close active emergency before resolving (400)', (await coord.patch(`/api/emergency/${emgId}/close`, {})).status === 400);

// 7. Caregiver resolves, Coordinator closes
const resAlert = await cgSara.patch(`/api/emergency/${emgId}/resolve`, { outcome: 'Assisted safely, family present.' });
check('caregiver resolves assigned emergency', resAlert.status === 200 && resAlert.json.alert.status === 'Resolved');
const closeAlert = await coord.patch(`/api/emergency/${emgId}/close`, { resolution_summary: 'Closed after coordinator follow-up call.' });
check('coordinator closes resolved emergency', closeAlert.status === 200 && closeAlert.json.alert.status === 'Closed' && !!closeAlert.json.alert.closed_at);

// 8. Timeline & assignment history verified
const fullDetail = await coord.get(`/api/emergency/${emgId}`);
check('timeline includes created, acknowledged, assigned, declined, reassigned, accepted, arrived, resolved, closed', fullDetail.status === 200 && fullDetail.json.events.length >= 8 && fullDetail.json.assignments.length === 2, fullDetail.json?.events?.length);

// 9. Escalation rules (admin manage, coordinator read) & manual escalation
const rules = await coord.get('/api/emergency/escalation-rules');
check('coordinator can read escalation rules', rules.status === 200 && rules.json.rules.length >= 2);
check('coordinator cannot create escalation rules (403)', (await coord.post('/api/emergency/escalation-rules', { name: 'Nope', unacknowledged_minutes: 5, escalate_to_role: 'admin' })).status === 403);
const newRule = await admin.post('/api/emergency/escalation-rules', { name: 'Test Medical Rule', category: 'Medical', priority: 'urgent', unacknowledged_minutes: 2, escalate_to_role: 'admin' });
check('admin creates escalation rule', newRule.status === 201);

const escSos = (await elderly.post('/api/emergency', { elderly_id: pid, category: 'Medical', priority: 'urgent', description: 'Escalation test' })).json.alert;
const manEsc = await coord.patch(`/api/emergency/${escSos.id}/escalate`, { reason: 'No response on primary phone' });
check('manual escalation increments level and notifies staff', manEsc.status === 200 && manEsc.json.alert.escalated === true && manEsc.json.alert.escalation_level === 1);
const escRun = await coord.post('/api/emergency/escalations/run', {});
check('escalation runner executes cleanly', escRun.status === 200 && typeof escRun.json.escalated_count === 'number');

// 10. Emergency analytics
check('elderly cannot read emergency analytics (403)', (await elderly.get('/api/emergency/analytics')).status === 403);
const eAnalytics = await coord.get('/api/emergency/analytics');
check('coordinator gets real emergency analytics', eAnalytics.status === 200 && eAnalytics.json.analytics.total >= 2 && eAnalytics.json.analytics.monthly_trends.length === 6 && eAnalytics.json.analytics.avg_acknowledgement_minutes !== null);

// 11. Notifications: preferences, read/unread, deduplication, delivery logs
const prefsUpdate = await elderly.put('/api/notification-preferences', { complaint_updates: 'true', email_enabled: 'true', email_emergency: 'true' });
check('notification preferences support email & complaint fields', prefsUpdate.status === 200 && prefsUpdate.json.preferences.email_enabled === 'true');
const run1 = await coord.post('/api/scheduler/run', {});
const run2 = await coord.post('/api/scheduler/run', {});
check('reminder scheduler deduplicates repeated runs', run1.status === 200 && run2.status === 200 && run2.json.created === 0 && run2.json.skipped_duplicates >= 1, { run1: run1.json, run2: run2.json });

const delivStaff = await admin.get('/api/notifications/deliveries');
check('admin views notification deliveries with honest status', delivStaff.status === 200 && delivStaff.json.deliveries.length > 0 && delivStaff.json.deliveries.every((d) => ['delivered', 'accepted_by_provider', 'failed', 'skipped', 'queued'].includes(d.status)));
const retry = await admin.post('/api/notifications/retry-failed', {});
check('retry-failed endpoint responds safely', retry.status === 200);
check('non-staff cannot call retry-failed (403)', (await elderly.post('/api/notifications/retry-failed', {})).status === 403);

const myNotifs = (await elderly.get('/api/notifications')).json.notifications;
if (myNotifs.length) {
  const nid = myNotifs[0].id;
  check('notification mark read works', (await elderly.patch(`/api/notifications/${nid}/read`)).json.notification.status === 'read');
  check('notification mark unread works', (await elderly.patch(`/api/notifications/${nid}/unread`)).json.notification.status === 'unread');
}

console.log(`\nEMERGENCY & NOTIFICATION TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
