const BASE = process.env.API_BASE || 'http://127.0.0.1:4000';
const CSRF = { 'X-Requested-With': 'CareConnect' };
let pass = 0, fail = 0;

const check = (name, ok, detail = '') => {
  if (ok) {
    pass++;
    console.log('PASS', name);
  } else {
    fail++;
    console.error('FAIL', name, detail);
  }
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
      if (nv.endsWith('=')) cookie = '';
      else cookie = nv;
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

const elderlyA = makeClient();
const familyA = makeClient();
const elderlyB = makeClient();
const familyUnlinked = makeClient();
const caregiver = makeClient();
const coordinator = makeClient();
const admin = makeClient();

// Setup accounts
await elderlyA.login('elderly@demo.local', 'elderly123');
await familyA.login('family@demo.local', 'family123');
await caregiver.login('caregiver@demo.local', 'caregiver123');
await coordinator.login('coordinator@demo.local', 'coordinator123');
await admin.login('admin@demo.local', 'admin123');

const regEldB = await makeClient().post('/api/auth/register', {
  name: 'Complaints Elderly B',
  email: 'cmp.elderly.b@test.local',
  phone: '0300-7770001',
  password: 'Password123!',
  role: 'elderly',
  address: 'Lahore',
});
check('setup: register elderly B', regEldB.status === 201, regEldB.text);
await elderlyB.login('cmp.elderly.b@test.local', 'Password123!');

const regFamU = await makeClient().post('/api/auth/register', {
  name: 'Complaints Unlinked Family',
  email: 'cmp.family.unlinked@test.local',
  phone: '0300-7770002',
  password: 'Password123!',
  role: 'family',
});
check('setup: register unlinked family', regFamU.status === 201, regFamU.text);
await familyUnlinked.login('cmp.family.unlinked@test.local', 'Password123!');

const profileA = (await elderlyA.get('/api/profiles')).json.profiles[0];
const profileB = (await elderlyB.get('/api/profiles')).json.profiles[0];
const reqsA = (await elderlyA.get('/api/requests')).json.requests;
const apptsA = (await elderlyA.get('/api/appointments')).json.appointments;

// 1. Default categories
const catsRes = await elderlyA.get('/api/complaint-categories');
const catNames = (catsRes.json?.categories || []).map((c) => c.name);
const requiredCats = [
  'Caregiver Behavior',
  'Care Service Quality',
  'Medication Assistance',
  'Appointment Issues',
  'Transportation Problems',
  'Staff Behavior',
  'Technical Issues',
  'Other',
];
check('default 8 complaint categories available', catsRes.status === 200 && requiredCats.every((c) => catNames.includes(c)), JSON.stringify(catNames));

// 2. Caregiver MUST be blocked from all complaint endpoints
check('caregiver blocked from GET /api/complaint-categories (403)', (await caregiver.get('/api/complaint-categories')).status === 403);
check('caregiver blocked from GET /api/complaints (403)', (await caregiver.get('/api/complaints')).status === 403);
check('caregiver blocked from POST /api/complaints (403)', (await caregiver.post('/api/complaints', { elderly_profile_id: profileA.id, category: 'Other', subject: 'Test subject', description: 'Caregiver should not submit complaints.' })).status === 403);
check('caregiver blocked from GET /api/complaints/analytics (403)', (await caregiver.get('/api/complaints/analytics')).status === 403);

// 3. Elderly submission + validation
const badShort = await elderlyA.post('/api/complaints', { category: 'Other', subject: 'Hi', description: 'Short' });
check('rejects short subject/description (400)', badShort.status === 400);

const badCat = await elderlyA.post('/api/complaints', { category: 'Nonexistent Category', subject: 'Valid subject', description: 'Valid description over ten characters.' });
check('rejects invalid category (400)', badCat.status === 400);

const eldCreate = await elderlyA.post('/api/complaints', {
  category: 'Care Service Quality',
  priority: 'high',
  subject: 'Late grocery delivery',
  description: 'The weekly grocery assistance arrived two hours later than expected.',
  related_request_id: reqsA[0]?.id || undefined,
  related_appointment_id: apptsA[0]?.id || undefined,
});
check('elderly submits complaint with unique CMP reference', eldCreate.status === 201 && /^CMP-\d{8}-[A-F0-9]{6}$/.test(eldCreate.json?.complaint?.complaint_reference || ''), eldCreate.text);
const c1 = eldCreate.json.complaint;

// Elderly submission notification
const eldNotifs1 = (await elderlyA.get('/api/notifications')).json.notifications;
check('elderly notified on complaint submission', eldNotifs1.some((n) => n.type === 'complaint_submitted' && n.ref_id === `${c1.id}:submitted`));
const coordNotifs1 = (await coordinator.get('/api/notifications')).json.notifications;
check('coordinator notified on new complaint', coordNotifs1.some((n) => n.type === 'complaint_new' && n.ref_id === `${c1.id}:new`));

// 4. Elderly B cannot access elderly A's complaint or submit for profile A
check('elderly B cannot submit for profile A (403)', (await elderlyB.post('/api/complaints', { elderly_profile_id: profileA.id, category: 'Other', subject: 'Cross profile test', description: 'Should be rejected for unowned profile.' })).status === 403);
check('elderly B cannot read complaint A (403)', (await elderlyB.get(`/api/complaints/${c1.id}`)).status === 403);
const listB = (await elderlyB.get('/api/complaints')).json.complaints;
check('elderly B list excludes complaint A', !listB.some((x) => x.id === c1.id));

// 5. Family linked-profile permissions & isolation
check('unlinked family cannot submit for profile A (403)', (await familyUnlinked.post('/api/complaints', { elderly_profile_id: profileA.id, category: 'Other', subject: 'Unauthorized family', description: 'Unlinked family should never submit.' })).status === 403);
check('unlinked family cannot read complaint A (403)', (await familyUnlinked.get(`/api/complaints/${c1.id}`)).status === 403);
check('unlinked family list is empty', (await familyUnlinked.get('/api/complaints')).json.complaints.length === 0);

const famCreate = await familyA.post('/api/complaints', {
  elderly_profile_id: profileA.id,
  category: 'Transportation Problems',
  priority: 'normal',
  subject: 'Driver arrived late',
  description: 'Pickup for the medical centre visit was delayed by 30 minutes.',
});
check('linked family submits complaint for linked elderly', famCreate.status === 201 && famCreate.json?.complaint?.elderly_profile_id === profileA.id, famCreate.text);
const c2 = famCreate.json.complaint;

const famList = (await familyA.get('/api/complaints')).json.complaints;
check('linked family sees own & linked elderly complaints', famList.some((x) => x.id === c1.id) && famList.some((x) => x.id === c2.id));

// Cross-profile related request rejected
const reqB = await elderlyB.post('/api/requests', { elderly_id: profileB.id, category: 'Shopping', description: 'Elderly B request' });
const crossRel = await familyA.post('/api/complaints', {
  elderly_profile_id: profileA.id,
  category: 'Care Service Quality',
  subject: 'Cross request check',
  description: 'Attempting to attach a request belonging to another elderly profile.',
  related_request_id: reqB.json?.request?.id,
});
check('rejects related request from another elderly profile (400)', crossRel.status === 400, crossRel.text);

// 6. Unauthorized role updates blocked
check('elderly cannot update complaint status (403)', (await elderlyA.patch(`/api/complaints/${c1.id}`, { status: 'Resolved' })).status === 403);
check('family cannot add internal note (403)', (await familyA.post(`/api/complaints/${c1.id}/activities`, { activity_type: 'internal_note', message: 'Sneaky note' })).status === 403);
check('elderly cannot read analytics (403)', (await elderlyA.get('/api/complaints/analytics')).status === 403);

// 7. Coordinator workflow: search, filter, assign, internal notes, action taken, info request
const coordSearch = await coordinator.get(`/api/complaints?q=${encodeURIComponent(c1.complaint_reference)}&category=${encodeURIComponent('Care Service Quality')}`);
check('coordinator search & category filter work', coordSearch.status === 200 && coordSearch.json.complaints.length === 1 && coordSearch.json.complaints[0].id === c1.id);

const cgUser = (await caregiver.get('/api/auth/me')).json.user;
const badAssign = await coordinator.patch(`/api/complaints/${c1.id}`, { assigned_to: cgUser.id });
check('rejects assigning complaint to caregiver (400)', badAssign.status === 400);

const coordUser = (await coordinator.get('/api/auth/me')).json.user;
const assignRes = await coordinator.patch(`/api/complaints/${c1.id}`, { assigned_to: coordUser.id, status: 'Under Review' });
check('coordinator assigns & moves complaint to Under Review', assignRes.status === 200 && assignRes.json.complaint.status === 'Under Review' && assignRes.json.complaint.assigned_to === coordUser.id);

// Internal investigation note — STRICT PRIVACY CHECK!
const secretPhrase = 'CONFIDENTIAL-INTERNAL-INVESTIGATION-XYZ-991';
const noteRes = await coordinator.post(`/api/complaints/${c1.id}/activities`, {
  activity_type: 'internal_note',
  is_internal: false, // server MUST force true for internal_note!
  message: secretPhrase,
});
check('coordinator records internal investigation note (forced internal)', noteRes.status === 201 && noteRes.json.activity.is_internal === true);

const staffDetail = await coordinator.get(`/api/complaints/${c1.id}`);
check('coordinator sees internal note in detail view', staffDetail.status === 200 && staffDetail.json.activities.some((a) => a.message === secretPhrase && a.is_internal === true));

const eldDetail = await elderlyA.get(`/api/complaints/${c1.id}`);
check('elderly NEVER sees internal investigation note', eldDetail.status === 200 && !eldDetail.text.includes(secretPhrase) && eldDetail.json.complaint.internal_notes_count === undefined);

const famDetail = await familyA.get(`/api/complaints/${c1.id}`);
check('family NEVER sees internal investigation note', famDetail.status === 200 && !famDetail.text.includes(secretPhrase) && famDetail.json.complaint.internal_notes_count === undefined);

const eldNotifsAfterNote = (await elderlyA.get('/api/notifications')).json.notifications;
check('internal note sends NO notification to elderly', !eldNotifsAfterNote.some((n) => n.message.includes(secretPhrase)));

const auditRes = await admin.get('/api/audit-logs?page_size=100');
check('audit log does NOT leak internal note body', auditRes.status === 200 && !auditRes.text.includes(secretPhrase));

// Action taken + Info requested
const actRes = await coordinator.post(`/api/complaints/${c1.id}/activities`, {
  activity_type: 'action_taken',
  is_internal: false,
  message: 'Contacted the grocery dispatch team to review arrival timing.',
});
check('coordinator records public action taken', actRes.status === 201 && actRes.json.activity.is_internal === false);

const infoRes = await coordinator.post(`/api/complaints/${c1.id}/activities`, {
  activity_type: 'info_requested',
  is_internal: false,
  message: 'Please share the approximate time the groceries arrived.',
});
check('coordinator requests additional info', infoRes.status === 201);
const eldNotifsInfo = (await elderlyA.get('/api/notifications')).json.notifications;
check('elderly notified when additional info requested', eldNotifsInfo.some((n) => n.type === 'complaint_info_requested' && n.message.includes('approximate time')));

// Resolve & close
const resRes = await coordinator.patch(`/api/complaints/${c1.id}`, {
  status: 'Resolved',
  resolution_summary: 'Discussed scheduling buffer with the caregiver team and confirmed earlier dispatch reminders.',
});
check('coordinator resolves complaint & records resolved_at', resRes.status === 200 && resRes.json.complaint.status === 'Resolved' && !!resRes.json.complaint.resolved_at);

const closeRes = await coordinator.patch(`/api/complaints/${c1.id}`, { status: 'Closed' });
check('coordinator closes resolved complaint', closeRes.status === 200 && closeRes.json.complaint.status === 'Closed');

const badReopen = await coordinator.patch(`/api/complaints/${c1.id}`, { status: 'In Progress' });
check('coordinator cannot transition Closed complaint to In Progress (400)', badReopen.status === 400);

const eldNotifsFinal = (await elderlyA.get('/api/notifications')).json.notifications;
check('elderly received resolved notification', eldNotifsFinal.some((n) => n.type === 'complaint_resolved'));
check('elderly received closed notification', eldNotifsFinal.some((n) => n.type === 'complaint_closed'));
const submitCount = eldNotifsFinal.filter((n) => n.type === 'complaint_submitted' && n.ref_id === `${c1.id}:submitted`).length;
check('no duplicate submission notifications', submitCount === 1);

// 8. Admin analytics & category management
const anRes = await admin.get('/api/complaints/analytics');
const an = anRes.json?.analytics;
check('admin complaint analytics returns accurate real counts', anRes.status === 200 && an.total >= 2 && an.by_status.Closed >= 1 && an.by_status.Submitted >= 1 && an.by_category.some((x) => x.category === 'Care Service Quality'), anRes.text);

check('coordinator cannot add complaint category (403)', (await coordinator.post('/api/complaint-categories', { name: 'Coord Cat' })).status === 403);
const addCat = await admin.post('/api/complaint-categories', { name: 'Billing & Fees', description: 'Billing questions' });
check('admin can create complaint category', addCat.status === 201 && addCat.json.category.name === 'Billing & Fees');
const dupCat = await admin.post('/api/complaint-categories', { name: 'billing & fees' });
check('duplicate complaint category rejected (409)', dupCat.status === 409);

// 9. Reject workflow on c2
const rejRes = await coordinator.patch(`/api/complaints/${c2.id}`, { status: 'Rejected', resolution_summary: 'Duplicate report of an already reviewed delay.' });
check('coordinator can reject complaint with summary', rejRes.status === 200 && rejRes.json.complaint.status === 'Rejected');

console.log(`\nCOMPLAINTS TESTS: ${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
