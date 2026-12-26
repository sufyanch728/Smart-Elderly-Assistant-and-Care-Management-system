import { Router } from 'express';
import { all, get, insert, one, update } from '../db.js';
import {
  audit,
  auth,
  canManageElderly,
  caregiverOf,
  elderlyContext,
  isStaff,
  notifyRoles,
  rateLimit,
  requireFields,
  roles,
  wrap,
} from '../shared.js';
import { buildCsv, buildPdf, buildXlsx } from '../exportUtils.js';
import { isAdminOnlyComplaint } from './complaints.js';

const r = Router();
r.use(auth);

const ACTIVE_EMERGENCY_STATUSES = ['Active', 'New', 'Acknowledged', 'Assigned', 'Responding'];
const isActiveEmergency = (s) => ACTIVE_EMERGENCY_STATUSES.includes(s);
const ADMIN_ONLY_REPORTS = new Set(['users']);
const VALID_REPORT_TYPES = ['users', 'care_operations', 'emergencies', 'complaints', 'caregiver_performance', 'monthly_summary'];

function minutesBetween(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const a = new Date(startIso).getTime();
  const b = new Date(endIso).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return (b - a) / 60000;
}

function resolveDateRange(query) {
  const range = String(query.range || '30d').toLowerCase();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  if (range === 'today') return { range: 'today', from: today, to: today };
  if (range === '7d') return { range: '7d', from: new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10), to: today };
  if (range === '90d') return { range: '90d', from: new Date(now.getTime() - 89 * 86400000).toISOString().slice(0, 10), to: today };
  if (range === 'custom') {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(query.date_from || '')) ? String(query.date_from) : new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(query.date_to || '')) ? String(query.date_to) : today;
    return { range: 'custom', from: from <= to ? from : to, to: from <= to ? to : from };
  }
  return { range: '30d', from: new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10), to: today };
}

function inDateRange(ts, from, to) {
  const d = String(ts || '').slice(0, 10);
  if (!d) return false;
  return d >= from && d <= to;
}

function pct(num, denom) {
  if (!denom) return null;
  return Number(((num / denom) * 100).toFixed(1));
}

function avg(arr) {
  if (!arr.length) return null;
  return Number((arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(1));
}

function countBy(rows, keyFn) {
  const out = {};
  for (const row of rows) {
    const k = typeof keyFn === 'function' ? keyFn(row) : (row[keyFn] || 'Unknown');
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

function buildDaySeries(from, to) {
  const days = [];
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const diffDays = Math.max(0, Math.round((end - start) / 86400000));
  // Cap chart series to at most 90 points to keep payload small
  const startDate = diffDays > 89 ? new Date(end.getTime() - 89 * 86400000) : start;
  for (let d = new Date(startDate); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

// ---------- Feedback ----------
r.post('/feedback', roles('elderly', 'family', 'admin'), wrap(async (req, res) => {
  const err = requireFields(req.body, ['request_id', 'rating']);
  if (err) return res.status(400).json({ error: err });
  const rating = Number(req.body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating must be between 1 and 5' });
  const reqRow = await get('assistance_requests', req.body.request_id);
  if (!reqRow) return res.status(404).json({ error: 'Request not found' });
  if (!isStaff(req.user) && !(await canManageElderly(req.user, reqRow.elderly_id))) {
    return res.status(403).json({ error: 'You can only rate requests for your own profile' });
  }
  if (reqRow.status !== 'Completed') return res.status(400).json({ error: 'You can rate a request after it has been completed' });
  if ((await all('feedback', { request_id: reqRow.id })).some((x) => x.submitted_by === req.user.id)) {
    return res.status(409).json({ error: 'You have already rated this request', code: 'duplicate_feedback' });
  }
  const f = await insert('feedback', {
    request_id: reqRow.id,
    elderly_id: reqRow.elderly_id,
    caregiver_id: reqRow.assigned_caregiver_id || '',
    submitted_by: req.user.id,
    rating: String(rating),
    comments: String(req.body.comments || '').slice(0, 2000),
  });
  await notifyRoles(['coordinator', 'admin'], 'feedback', 'New feedback received', `Rating ${rating}/5 for ${reqRow.category} request.`, 'feedback', f.id);
  await audit(req.user.id, 'feedback', 'feedback', f.id, `Rating ${rating}`);
  res.status(201).json({ feedback: f });
}));

r.get('/feedback', wrap(async (req, res) => {
  let rows = await all('feedback');
  if (req.user.role === 'elderly' || req.user.role === 'family') rows = rows.filter((x) => x.submitted_by === req.user.id);
  else if (req.user.role === 'caregiver') {
    const cg = await caregiverOf(req.user);
    rows = cg ? rows.filter((x) => x.caregiver_id === cg.id) : [];
  }
  res.json({ feedback: rows });
}));

// ---------- Role-scoped summary (existing contract preserved) ----------
async function summary(user) {
  let [users, profiles, requests, tasks, meds, appts, alerts, trips, feedback] = await Promise.all(
    ['users', 'elderly_profiles', 'assistance_requests', 'caregiver_tasks', 'medications', 'appointments', 'emergency_alerts', 'transport_requests', 'feedback'].map((t) => all(t))
  );
  if (!isStaff(user)) {
    const ids = (await elderlyContext(user)) || [];
    const mine = (row) => ids.includes(row.elderly_id);
    const cg = await caregiverOf(user);
    users = [];
    profiles = profiles.filter((p) => ids.includes(p.id));
    meds = meds.filter(mine);
    appts = appts.filter(mine);
    alerts = alerts.filter(mine);
    if (cg) {
      requests = requests.filter((x) => x.assigned_caregiver_id === cg.id);
      tasks = tasks.filter((x) => x.caregiver_id === cg.id);
      trips = trips.filter((x) => x.assigned_caregiver_id === cg.id);
      feedback = feedback.filter((x) => x.caregiver_id === cg.id);
    } else {
      requests = requests.filter(mine);
      tasks = tasks.filter(mine);
      trips = trips.filter(mine);
      feedback = feedback.filter((x) => x.submitted_by === user.id);
    }
  }
  return {
    users: users.length,
    elderly_profiles: profiles.length,
    requests: requests.length,
    requests_by_status: countBy(requests, 'status'),
    tasks: tasks.length,
    tasks_by_status: countBy(tasks, 'status'),
    medications: meds.length,
    appointments: appts.length,
    active_emergency_alerts: alerts.filter((a) => isActiveEmergency(a.status)).length,
    emergency_alerts: alerts.length,
    transport_requests: trips.length,
    transport_by_status: countBy(trips, 'status'),
    feedback: feedback.length,
    average_rating: feedback.length ? (feedback.reduce((s, x) => s + Number(x.rating || 0), 0) / feedback.length).toFixed(2) : '0',
  };
}

r.get('/reports/summary', roles('coordinator', 'admin', 'family', 'elderly', 'caregiver'), wrap(async (req, res) => res.json({ summary: await summary(req.user) })));

// Legacy CSV endpoint preserved (with formula-injection safety added in Stage H)
r.get('/reports/export.csv', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const rows = await all('assistance_requests');
  const csv = buildCsv(
    ['id', 'elderly_id', 'category', 'description', 'priority', 'status', 'assigned_caregiver_id', 'created_at', 'completed_at'],
    rows.map((x) => [x.id, x.elderly_id, x.category, x.description, x.priority, x.status, x.assigned_caregiver_id, x.created_at, x.completed_at])
  );
  await insert('report_exports', {
    generated_by: req.user.id,
    report_type: 'care_operations',
    format: 'csv',
    filters_json: JSON.stringify({ legacy_endpoint: true }),
    record_count: String(rows.length),
    file_name: 'smart-elderly-requests.csv',
    access_scope: 'staff',
  });
  await audit(req.user.id, 'export_csv', 'reports', '', 'Requests CSV exported');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="smart-elderly-requests.csv"');
  res.send(csv);
}));

// ---------- Stage G: Comprehensive Analytics API ----------
r.get('/reports/analytics', roles('admin', 'coordinator'), wrap(async (req, res) => {
  const { range, from, to } = resolveDateRange(req.query);
  const roleFilter = req.query.role ? String(req.query.role) : '';
  const categoryFilter = req.query.category ? String(req.query.category) : '';
  const statusFilter = req.query.status ? String(req.query.status) : '';

  const [users, profiles, caregivers, requests, tasks, meds, medRecords, appts, alerts, trips, feedback, complaints] = await Promise.all([
    all('users'),
    all('elderly_profiles'),
    all('caregivers'),
    all('assistance_requests'),
    all('caregiver_tasks'),
    all('medications'),
    all('medication_records'),
    all('appointments'),
    all('emergency_alerts'),
    all('transport_requests'),
    all('feedback'),
    all('complaints'),
  ]);

  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const filteredUsers = roleFilter ? users.filter((u) => u.role === roleFilter) : users;
  const usersInRange = filteredUsers.filter((u) => inDateRange(u.created_at, from, to));

  let reqsInRange = requests.filter((x) => inDateRange(x.created_at, from, to));
  if (categoryFilter) reqsInRange = reqsInRange.filter((x) => x.category === categoryFilter);
  if (statusFilter) reqsInRange = reqsInRange.filter((x) => x.status === statusFilter);

  let tasksInRange = tasks.filter((x) => inDateRange(x.created_at, from, to));
  if (statusFilter) tasksInRange = tasksInRange.filter((x) => x.status === statusFilter);

  const medRecordsInRange = medRecords.filter((x) => inDateRange(x.recorded_at || x.created_at, from, to));
  const apptsInRange = appts.filter((x) => inDateRange(x.appointment_date || x.created_at, from, to));
  const tripsInRange = trips.filter((x) => inDateRange(x.travel_date || x.created_at, from, to));
  const alertsInRange = alerts.filter((x) => inDateRange(x.created_at, from, to));
  let complaintsInRange = complaints.filter((x) => inDateRange(x.created_at, from, to));
  if (categoryFilter) complaintsInRange = complaintsInRange.filter((x) => x.category === categoryFilter);
  if (statusFilter) complaintsInRange = complaintsInRange.filter((x) => x.status === statusFilter);
  const feedbackInRange = feedback.filter((x) => inDateRange(x.created_at, from, to));

  // Overdue tasks heuristic: open tasks older than 48 hours
  const overdueCutoff = Date.now() - 48 * 3600 * 1000;
  const overdueTasks = tasks.filter(
    (t) => ['Assigned', 'Accepted', 'In Progress'].includes(t.status) && new Date(t.created_at).getTime() < overdueCutoff
  ).length;

  // Caregiver workload (all approved caregivers)
  const cgWorkload = caregivers
    .filter((c) => c.status === 'approved')
    .map((cg) => {
      const cgTasks = tasksInRange.filter((t) => t.caregiver_id === cg.id);
      const cgFb = feedbackInRange.filter((f) => f.caregiver_id === cg.id);
      const cgEmg = alertsInRange.filter((a) => a.assigned_caregiver_id === cg.id);
      return {
        caregiver_id: cg.id,
        name: userMap[cg.user_id]?.name || 'Caregiver',
        availability: cg.availability,
        specialization: cg.specialization,
        active_tasks: cgTasks.filter((t) => ['Assigned', 'Accepted', 'In Progress'].includes(t.status)).length,
        completed_tasks: cgTasks.filter((t) => t.status === 'Completed').length,
        total_tasks: cgTasks.length,
        emergency_assignments: cgEmg.length,
        average_rating: avg(cgFb.map((f) => Number(f.rating || 0))),
        feedback_count: cgFb.length,
      };
    })
    .sort((a, b) => b.total_tasks - a.total_tasks || a.name.localeCompare(b.name));

  // Emergency response metrics
  const ackSamples = alertsInRange.map((a) => minutesBetween(a.created_at, a.acknowledged_at)).filter((v) => v !== null);
  const emgResSamples = alertsInRange.map((a) => minutesBetween(a.created_at, a.resolved_at)).filter((v) => v !== null);
  const cmpResSamples = complaintsInRange.map((c) => minutesBetween(c.created_at, c.resolved_at)).filter((v) => v !== null);

  // Care quality operational rates
  const takenMeds = medRecordsInRange.filter((m) => m.status === 'taken').length;
  const skippedMeds = medRecordsInRange.filter((m) => m.status === 'skipped').length;
  const reqCompleted = reqsInRange.filter((x) => x.status === 'Completed').length;
  const apptCompleted = apptsInRange.filter((x) => x.status === 'Completed').length;
  const tripCompleted = tripsInRange.filter((x) => x.status === 'Completed').length;
  const cmpResolved = complaintsInRange.filter((x) => ['Resolved', 'Closed'].includes(x.status)).length;

  // Daily trend series
  const days = buildDaySeries(from, to);
  const bucket = () => Object.fromEntries(days.map((d) => [d, 0]));
  const reqSeries = bucket();
  const emgSeries = bucket();
  const cmpSeries = bucket();
  const regSeries = bucket();
  for (const x of reqsInRange) { const d = String(x.created_at || '').slice(0, 10); if (d in reqSeries) reqSeries[d]++; }
  for (const x of alertsInRange) { const d = String(x.created_at || '').slice(0, 10); if (d in emgSeries) emgSeries[d]++; }
  for (const x of complaintsInRange) { const d = String(x.created_at || '').slice(0, 10); if (d in cmpSeries) cmpSeries[d]++; }
  for (const x of usersInRange) { const d = String(x.created_at || '').slice(0, 10); if (d in regSeries) regSeries[d]++; }

  const categories = [...new Set([...requests.map((x) => x.category), ...complaints.map((x) => x.category)].filter(Boolean))].sort();

  res.json({
    analytics: {
      generated_at: new Date().toISOString(),
      filters: { range, date_from: from, date_to: to, role: roleFilter, category: categoryFilter, status: statusFilter },
      available_categories: categories,
      users: {
        total: filteredUsers.length,
        new_in_range: usersInRange.length,
        active: filteredUsers.filter((u) => u.status === 'active').length,
        inactive: filteredUsers.filter((u) => u.status === 'inactive').length,
        pending_approval: filteredUsers.filter((u) => u.status === 'pending_approval').length,
        by_role: { elderly: 0, family: 0, caregiver: 0, coordinator: 0, admin: 0, ...countBy(filteredUsers, 'role') },
        elderly_profiles: profiles.length,
        caregivers_registered: caregivers.length,
        caregivers_approved: caregivers.filter((c) => c.status === 'approved').length,
      },
      operations: {
        requests_total: reqsInRange.length,
        requests_by_status: { Submitted: 0, Assigned: 0, 'In Progress': 0, Completed: 0, Cancelled: 0, ...countBy(reqsInRange, 'status') },
        requests_by_category: Object.entries(countBy(reqsInRange, 'category')).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
        requests_by_priority: { low: 0, normal: 0, high: 0, urgent: 0, ...countBy(reqsInRange, 'priority') },
        tasks_total: tasksInRange.length,
        tasks_completed: tasksInRange.filter((t) => t.status === 'Completed').length,
        tasks_pending: tasksInRange.filter((t) => ['Assigned', 'Accepted', 'In Progress'].includes(t.status)).length,
        tasks_overdue: overdueTasks,
        tasks_by_status: countBy(tasksInRange, 'status'),
        medications_scheduled: meds.filter((m) => m.reminder_status === 'active').length,
        medication_records_total: medRecordsInRange.length,
        appointments_total: apptsInRange.length,
        appointments_by_status: countBy(apptsInRange, 'status'),
        transport_total: tripsInRange.length,
        transport_by_status: countBy(tripsInRange, 'status'),
        caregiver_workload: cgWorkload,
      },
      emergencies: {
        total_in_range: alertsInRange.length,
        active_now: alerts.filter((a) => isActiveEmergency(a.status)).length,
        unacknowledged_now: alerts.filter((a) => ['New', 'Active'].includes(a.status) && !a.acknowledged_at).length,
        resolved_in_range: alertsInRange.filter((a) => ['Resolved', 'Closed'].includes(a.status)).length,
        escalated_in_range: alertsInRange.filter((a) => a.escalated === 'true').length,
        by_category: Object.entries(countBy(alertsInRange, (a) => a.category || a.alert_type || 'SOS')).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
        by_status: countBy(alertsInRange, 'status'),
        avg_acknowledgement_minutes: avg(ackSamples),
        avg_resolution_minutes: avg(emgResSamples),
      },
      complaints: {
        total_in_range: complaintsInRange.length,
        open_now: complaints.filter((c) => !['Resolved', 'Closed', 'Rejected'].includes(c.status)).length,
        resolved_in_range: cmpResolved,
        by_status: { Submitted: 0, 'Under Review': 0, 'In Progress': 0, Resolved: 0, Closed: 0, Rejected: 0, ...countBy(complaintsInRange, 'status') },
        by_category: Object.entries(countBy(complaintsInRange, 'category')).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
        avg_resolution_hours: cmpResSamples.length ? Number((avg(cmpResSamples) / 60).toFixed(1)) : null,
      },
      care_quality: {
        request_completion_rate: pct(reqCompleted, reqsInRange.length),
        medication_adherence_rate: pct(takenMeds, medRecordsInRange.length),
        medication_taken_count: takenMeds,
        medication_skipped_count: skippedMeds,
        appointment_completion_rate: pct(apptCompleted, apptsInRange.length),
        transport_completion_rate: pct(tripCompleted, tripsInRange.length),
        complaint_resolution_rate: pct(cmpResolved, complaintsInRange.length),
        average_caregiver_rating: avg(feedbackInRange.map((f) => Number(f.rating || 0))),
        feedback_count: feedbackInRange.length,
        disclaimer: 'Operational metrics reflect recorded application activity only and do not constitute clinical or medical effectiveness evaluations.',
      },
      trends: days.map((date) => ({
        date,
        requests: reqSeries[date],
        emergencies: emgSeries[date],
        complaints: cmpSeries[date],
        registrations: regSeries[date],
      })),
    },
  });
}));

// ---------- Stage G: Role-scoped Report Dataset Builder & Exports (CSV, PDF, XLSX) ----------
async function buildReportDataset(reportType, user, query) {
  const { from, to, range } = resolveDateRange(query);
  const [users, profiles, caregivers, requests, tasks, alerts, complaints, feedback] = await Promise.all([
    all('users'),
    all('elderly_profiles'),
    all('caregivers'),
    all('assistance_requests'),
    all('caregiver_tasks'),
    all('emergency_alerts'),
    all('complaints'),
    all('feedback'),
  ]);
  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const profileMap = Object.fromEntries(profiles.map((p) => [p.id, p]));
  const elderlyName = (eid) => {
    const p = profileMap[eid];
    return p ? userMap[p.user_id]?.name || '' : '';
  };

  if (reportType === 'users') {
    // Never include password hashes, tokens, or auth_user_id!
    const filtered = users.filter((u) => (!query.role || u.role === query.role) && (!query.status || u.status === query.status));
    return {
      title: 'User Accounts Report',
      subtitle: `Generated by ${user.name} (${user.role}) · Admin Only`,
      headers: ['Name', 'Email', 'Phone', 'Role', 'Status', 'Registered'],
      rows: filtered.map((u) => [u.name, u.email, u.phone || '', u.role, u.status, String(u.created_at || '').slice(0, 10)]),
      metaLines: [`Range note: Full user directory (${filtered.length} accounts)`, `Generated: ${new Date().toISOString()}`],
      accessScope: 'admin_only',
    };
  }

  if (reportType === 'care_operations') {
    const rows = requests.filter((x) => inDateRange(x.created_at, from, to) && (!query.status || x.status === query.status) && (!query.category || x.category === query.category));
    return {
      title: 'Care Operations Report',
      subtitle: `Period: ${from} to ${to} (${range})`,
      headers: ['Date', 'Elderly', 'Category', 'Priority', 'Status', 'Description', 'Completed'],
      rows: rows.map((x) => [
        String(x.created_at || '').slice(0, 10),
        elderlyName(x.elderly_id),
        x.category,
        x.priority,
        x.status,
        x.description,
        x.completed_at ? String(x.completed_at).slice(0, 10) : '',
      ]),
      metaLines: [`Period: ${from} to ${to}`, `Records: ${rows.length}`, `Generated by: ${user.name}`],
      accessScope: 'staff',
    };
  }

  if (reportType === 'emergencies') {
    const rows = alerts.filter((a) => inDateRange(a.created_at, from, to) && (!query.status || a.status === query.status) && (!query.category || (a.category || a.alert_type) === query.category));
    return {
      title: 'Emergency History Report',
      subtitle: `Period: ${from} to ${to} (${range})`,
      headers: ['Reference', 'Date', 'Elderly', 'Category', 'Priority', 'Status', 'Escalated', 'Outcome'],
      rows: rows.map((a) => [
        a.reference_code || a.id.slice(0, 8),
        String(a.created_at || '').slice(0, 16).replace('T', ' '),
        elderlyName(a.elderly_id),
        a.category || a.alert_type || 'SOS',
        a.priority || 'urgent',
        a.status,
        a.escalated === 'true' ? 'Yes' : 'No',
        a.outcome || a.resolution_summary || '',
      ]),
      metaLines: [`Period: ${from} to ${to}`, `Records: ${rows.length}`, `Note: Operational alert log only; not an emergency dispatch record.`],
      accessScope: 'staff',
    };
  }

  if (reportType === 'complaints') {
    // NEVER include internal investigation notes in exported complaint reports!
    // Complaints about staff conduct are admin-only: coordinators never export them.
    const rows = complaints.filter((c) => (user.role === 'admin' || !isAdminOnlyComplaint(c)) && inDateRange(c.created_at, from, to) && (!query.status || c.status === query.status) && (!query.category || c.category === query.category));
    return {
      title: 'Complaint Management Report',
      subtitle: `Period: ${from} to ${to} (Internal notes excluded)`,
      headers: ['Reference', 'Date', 'Category', 'Priority', 'Status', 'Subject', 'Resolution'],
      rows: rows.map((c) => [
        c.complaint_reference,
        String(c.created_at || '').slice(0, 10),
        c.category,
        c.priority,
        c.status,
        c.subject,
        c.resolution_summary || '',
      ]),
      metaLines: [`Period: ${from} to ${to}`, `Records: ${rows.length}`, `Privacy: Internal investigation notes are excluded from this export.`],
      accessScope: 'staff',
    };
  }

  if (reportType === 'caregiver_performance') {
    const cgRows = caregivers.map((cg) => {
      const cgTasks = tasks.filter((t) => t.caregiver_id === cg.id && inDateRange(t.created_at, from, to));
      const cgFb = feedback.filter((f) => f.caregiver_id === cg.id && inDateRange(f.created_at, from, to));
      const cgEmg = alerts.filter((a) => a.assigned_caregiver_id === cg.id && inDateRange(a.created_at, from, to));
      const avgRating = avg(cgFb.map((f) => Number(f.rating || 0)));
      return [
        userMap[cg.user_id]?.name || 'Caregiver',
        cg.status,
        cg.availability,
        String(cgTasks.length),
        String(cgTasks.filter((t) => t.status === 'Completed').length),
        String(cgEmg.length),
        avgRating !== null ? String(avgRating) : 'N/A',
      ];
    });
    return {
      title: 'Caregiver Performance Summary',
      subtitle: `Period: ${from} to ${to} (${range})`,
      headers: ['Caregiver', 'Status', 'Availability', 'Tasks Assigned', 'Tasks Completed', 'Emergencies', 'Avg Rating'],
      rows: cgRows,
      metaLines: [`Period: ${from} to ${to}`, `Caregivers: ${cgRows.length}`, `Generated by: ${user.name}`],
      accessScope: 'staff',
    };
  }

  // monthly_summary
  const monthBuckets = new Map();
  const bump = (ts, field) => {
    const m = String(ts || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    if (!monthBuckets.has(m)) monthBuckets.set(m, { requests: 0, completed_requests: 0, emergencies: 0, complaints: 0, new_users: 0 });
    monthBuckets.get(m)[field]++;
  };
  for (const x of requests) { bump(x.created_at, 'requests'); if (x.status === 'Completed') bump(x.created_at, 'completed_requests'); }
  for (const x of alerts) bump(x.created_at, 'emergencies');
  for (const x of complaints) bump(x.created_at, 'complaints');
  for (const x of users) bump(x.created_at, 'new_users');

  const months = [...monthBuckets.keys()].sort().reverse();
  return {
    title: 'Monthly Operations Summary',
    subtitle: `CareConnect System Summary · Generated by ${user.name}`,
    headers: ['Month', 'New Users', 'Care Requests', 'Completed Requests', 'Emergencies', 'Complaints'],
    rows: months.map((m) => {
      const b = monthBuckets.get(m);
      return [m, String(b.new_users), String(b.requests), String(b.completed_requests), String(b.emergencies), String(b.complaints)];
    }),
    metaLines: [`Months covered: ${months.length}`, `Generated: ${new Date().toISOString()}`],
    accessScope: 'staff',
  };
}

r.get(
  '/reports/exports/:format',
  rateLimit({ windowMs: 60 * 1000, max: 30 }, (req) => `export:${req.user.id}`),
  roles('admin', 'coordinator'),
  wrap(async (req, res) => {
    const format = String(req.params.format || '').toLowerCase();
    if (!['csv', 'pdf', 'xlsx'].includes(format)) {
      return res.status(400).json({ error: 'Format must be csv, pdf, or xlsx' });
    }
    const reportType = String(req.query.type || 'care_operations');
    if (!VALID_REPORT_TYPES.includes(reportType)) {
      return res.status(400).json({ error: `Invalid report type. Allowed: ${VALID_REPORT_TYPES.join(', ')}` });
    }
    if (ADMIN_ONLY_REPORTS.has(reportType) && req.user.role !== 'admin') {
      await audit(req.user.id, 'authorization_denied', 'reports', reportType, { role: req.user.role, format, reason: 'admin_only_export' });
      return res.status(403).json({ error: 'Only administrators can export user directory reports' });
    }

    const dataset = await buildReportDataset(reportType, req.user, req.query);
    const stamp = new Date().toISOString().slice(0, 10);
    const fileName = `careconnect-${reportType}-${stamp}.${format}`;

    await insert('report_exports', {
      generated_by: req.user.id,
      report_type: reportType,
      format,
      filters_json: JSON.stringify({
        range: req.query.range || '30d',
        date_from: req.query.date_from || null,
        date_to: req.query.date_to || null,
        category: req.query.category || null,
        status: req.query.status || null,
        role: req.query.role || null,
      }),
      record_count: String(dataset.rows.length),
      file_name: fileName,
      access_scope: dataset.accessScope,
    });
    await audit(req.user.id, 'report_export', 'reports', reportType, { format, file_name: fileName, rows: dataset.rows.length });

    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('X-Report-Records', String(dataset.rows.length));

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return res.send(buildCsv(dataset.headers, dataset.rows));
    }
    if (format === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      return res.send(buildXlsx({ sheetName: reportType, title: dataset.title, subtitle: dataset.subtitle, headers: dataset.headers, rows: dataset.rows }));
    }
    res.setHeader('Content-Type', 'application/pdf');
    return res.send(buildPdf(dataset));
  })
);

// ---------- Stage G: Reporting History ----------
r.get('/reports/history', roles('admin', 'coordinator'), wrap(async (req, res) => {
  let rows = await all('report_exports');
  if (req.user.role !== 'admin') {
    rows = rows.filter((x) => x.access_scope !== 'admin_only');
  }
  if (req.query.report_type) rows = rows.filter((x) => x.report_type === req.query.report_type);
  if (req.query.format) rows = rows.filter((x) => x.format === req.query.format);
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const users = Object.fromEntries((await all('users')).map((u) => [u.id, u]));
  const pageSize = Math.min(Math.max(parseInt(req.query.page_size) || 20, 1), 100);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(parseInt(req.query.page) || 1, 1), pages);

  res.json({
    exports: rows.slice((page - 1) * pageSize, page * pageSize).map((x) => ({
      ...x,
      record_count: Number(x.record_count || 0),
      generated_by_name: users[x.generated_by]?.name || 'Unknown',
      generated_by_role: users[x.generated_by]?.role || '',
    })),
    total,
    page,
    page_size: pageSize,
    pages,
  });
}));

// ---------- Audit Log ----------
r.get('/audit-logs', roles('admin', 'coordinator'), wrap(async (req, res) => {
  const pageSize = Math.min(Math.max(parseInt(req.query.page_size) || 25, 1), 100);
  const [allLogs, allUsers] = await Promise.all([all('audit_logs'), all('users')]);
  let rows = [...allLogs];
  if (req.query.action) rows = rows.filter((a) => a.action === req.query.action);
  if (req.query.user_id) rows = rows.filter((a) => a.user_id === req.query.user_id || a.entity_id === req.query.user_id);
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) rows = rows.filter((a) => `${a.action} ${a.entity_type} ${a.details}`.toLowerCase().includes(q));
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(parseInt(req.query.page) || 1, 1), pages);
  const users = Object.fromEntries(allUsers.map((u) => [u.id, u]));
  const actions = [...new Set(allLogs.map((a) => a.action))].sort();
  res.json({
    audit_logs: rows.slice((page - 1) * pageSize, page * pageSize).map((a) => ({
      ...a,
      actor_name: users[a.user_id]?.name || '',
      actor_email: users[a.user_id]?.email || '',
      target_name: a.entity_type === 'users' ? users[a.entity_id]?.name || '' : '',
    })),
    total,
    page,
    page_size: pageSize,
    pages,
    actions,
  });
}));

// ---------- Admin Dashboard (existing contract preserved + all active emergency statuses counted) ----------
r.get('/reports/admin-dashboard', roles('admin', 'coordinator'), wrap(async (req, res) => {
  const [users, profiles, requests, alerts, logs, caregivers] = await Promise.all(
    ['users', 'elderly_profiles', 'assistance_requests', 'emergency_alerts', 'audit_logs', 'caregivers'].map((t) => all(t))
  );
  const byName = Object.fromEntries(users.map((u) => [u.id, u]));
  const count = (rows, key) => rows.reduce((a, x) => { a[x[key]] = (a[x[key]] || 0) + 1; return a; }, {});
  const roleCounts = { elderly: 0, family: 0, caregiver: 0, coordinator: 0, admin: 0, ...count(users, 'role') };
  const statusCounts = { active: 0, inactive: 0, pending_approval: 0, ...count(users, 'status') };
  const reqStatus = { Submitted: 0, Assigned: 0, 'In Progress': 0, Completed: 0, Cancelled: 0, ...count(requests, 'status') };
  const days = [...Array(14)].map((_, i) => new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10));
  const regs = Object.fromEntries(days.map((d) => [d, 0]));
  for (const u of users) {
    const d = String(u.created_at || '').slice(0, 10);
    if (d in regs) regs[d]++;
  }
  const since7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const recent = (rows, n) => [...rows].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))).slice(0, n);
  const elderlyName = (id) => {
    const p = profiles.find((x) => x.id === id);
    return byName[p?.user_id]?.name || '';
  };
  const activeAlerts = alerts.filter((a) => isActiveEmergency(a.status));

  res.json({
    dashboard: {
      generated_at: new Date().toISOString(),
      users: { total: users.length, by_role: roleCounts, by_status: statusCounts },
      elderly_profiles: profiles.length,
      caregivers: {
        total: roleCounts.caregiver,
        approved: caregivers.filter((c) => c.status === 'approved').length,
        pending_approval: caregivers.filter((c) => c.status === 'pending_approval').length,
      },
      requests: { total: requests.length, pending: reqStatus.Submitted, active: reqStatus.Assigned + reqStatus['In Progress'], by_status: reqStatus },
      emergencies: {
        active: activeAlerts.length,
        total: alerts.length,
        last_7_days: alerts.filter((a) => String(a.created_at) >= since7).length,
        recent_active: recent(activeAlerts, 5).map((a) => ({
          id: a.id,
          reference_code: a.reference_code || '',
          status: a.status,
          alert_type: a.category || a.alert_type,
          description: a.description,
          created_at: a.created_at,
          elderly_name: elderlyName(a.elderly_id),
        })),
      },
      registrations_by_day: days.map((d) => ({ date: d, count: regs[d] })),
      recent_registrations: recent(users.filter((u) => !(req.user.role === 'coordinator' && u.role === 'coordinator' && u.status === 'pending_approval')), 6).map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, created_at: u.created_at })),
      recent_activity: recent(logs, 10).map((a) => ({
        id: a.id,
        action: a.action,
        entity_type: a.entity_type,
        details: a.details,
        created_at: a.created_at,
        actor_name: byName[a.user_id]?.name || 'System',
      })),
    },
  });
}));

// ---------- Settings ----------
const RESERVED_SETTINGS = ['admin_bootstrap_closed'];
r.get('/settings', wrap(async (req, res) => {
  let rows = await all('settings');
  if (!isStaff(req.user)) {
    rows = rows.filter((s) => !RESERVED_SETTINGS.includes(s.key));
  }
  res.json({ settings: rows });
}));
r.put('/settings', roles('admin'), wrap(async (req, res) => {
  const entries = Object.entries(req.body || {});
  const bad = entries.find(([k]) => !/^[a-z0-9_]{1,64}$/.test(k));
  if (bad) return res.status(400).json({ error: `Invalid setting key: ${bad[0]}` });
  const reserved = entries.find(([k]) => RESERVED_SETTINGS.includes(k));
  if (reserved) {
    await audit(req.user.id, 'authorization_denied', 'settings', reserved[0], { reason: 'reserved setting' });
    return res.status(403).json({ error: `${reserved[0]} is managed by the system and cannot be changed` });
  }
  const out = [];
  for (const [key, value] of entries) {
    const old = await one('settings', { key });
    out.push(old ? await update('settings', old.id, { value: String(value) }) : await insert('settings', { key, value: String(value) }));
  }
  await audit(req.user.id, 'settings_change', 'settings', entries.map(([k]) => k).join(','), { settings: entries.map(([k]) => k).join(','), by: req.user.email });
  res.json({ settings: out });
}));

export default r;
