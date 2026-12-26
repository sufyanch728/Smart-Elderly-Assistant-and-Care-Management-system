import crypto from 'node:crypto';
import { Router } from 'express';
import { all, get, insert, one, update } from '../db.js';
import {
  audit,
  auth,
  assignedCaregiverUserIds,
  canAccessElderly,
  canManageElderly,
  caregiverOf,
  elderlyContext,
  elderlyUserId,
  familyUserIds,
  isStaff,
  rateLimit,
  requireFields,
  roles,
  wrap,
} from '../shared.js';
import { dispatchNotification, dispatchToRoles, getEmailServiceStatus } from '../notificationService.js';

const r = Router();
r.use(auth);

export const EMERGENCY_CATEGORIES = ['SOS', 'Medical', 'Fall', 'Safety', 'Distress', 'Other'];
export const EMERGENCY_PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const EMERGENCY_STATUSES = ['New', 'Acknowledged', 'Assigned', 'Responding', 'Resolved', 'Closed', 'Cancelled'];
export const ACTIVE_EMERGENCY_STATUSES = ['New', 'Acknowledged', 'Assigned', 'Responding', 'Active'];

export const isEmergencyActive = (status) => ACTIVE_EMERGENCY_STATUSES.includes(status);

const STATUS_TRANSITIONS = {
  New: ['Acknowledged', 'Assigned', 'Responding', 'Resolved', 'Cancelled'],
  Active: ['Acknowledged', 'Assigned', 'Responding', 'Resolved', 'Cancelled'], // legacy compatibility
  Acknowledged: ['Assigned', 'Responding', 'Resolved', 'Cancelled'],
  Assigned: ['Acknowledged', 'Responding', 'Resolved', 'Cancelled'],
  Responding: ['Assigned', 'Resolved', 'Cancelled'],
  Resolved: ['Closed', 'Responding'],
  Closed: [],
  Cancelled: [],
};

const DEFAULT_ESCALATION_RULES = [
  { id: 'esc-urgent-5m', name: 'Urgent SOS — 5 minute escalation', category: 'all', priority: 'urgent', unacknowledged_minutes: '5', escalate_to_role: 'coordinator', notify_backup_staff: 'true', is_active: 'true' },
  { id: 'esc-high-15m', name: 'High Priority — 15 minute escalation', category: 'all', priority: 'high', unacknowledged_minutes: '15', escalate_to_role: 'admin', notify_backup_staff: 'true', is_active: 'true' },
];

async function ensureEscalationRules() {
  const existing = await all('escalation_rules');
  if (existing.length) return existing;
  for (const rule of DEFAULT_ESCALATION_RULES) {
    await insert('escalation_rules', rule);
  }
  return all('escalation_rules');
}

function generateReference() {
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `EMG-${day}-${rand}`;
}

async function uniqueReference() {
  for (let i = 0; i < 6; i++) {
    const ref = generateReference();
    if (!(await one('emergency_alerts', { reference_code: ref }))) return ref;
  }
  return `EMG-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

async function addEvent(alertId, actorId, eventType, { previousStatus = null, newStatus = null, caregiverId = null, message, metadata = null } = {}) {
  return insert('emergency_events', {
    alert_id: alertId,
    actor_id: actorId || null,
    event_type: eventType,
    previous_status: previousStatus,
    new_status: newStatus,
    caregiver_id: caregiverId || null,
    message: String(message || '').slice(0, 2000),
    metadata: metadata ? JSON.stringify(metadata).slice(0, 2000) : null,
  });
}

function minutesBetween(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const a = new Date(startIso).getTime();
  const b = new Date(endIso).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return (b - a) / 60000;
}

async function canReadAlert(user, alert) {
  if (isStaff(user)) return true;
  if (user.role === 'caregiver') {
    const cg = await caregiverOf(user);
    if (!cg) return false;
    // Assigned directly to this emergency OR currently assigned to this elderly profile.
    if (alert.assigned_caregiver_id && alert.assigned_caregiver_id === cg.id) return true;
    const ctx = await elderlyContext(user);
    return Array.isArray(ctx) && ctx.includes(alert.elderly_id);
  }
  return canAccessElderly(user, alert.elderly_id, 'read');
}

async function enrichAlert(a, ctxMaps = null) {
  const userMap = ctxMaps?.userMap || Object.fromEntries((await all('users')).map((u) => [u.id, u]));
  const profileMap = ctxMaps?.profileMap || Object.fromEntries((await all('elderly_profiles')).map((p) => [p.id, p]));
  const cgMap = ctxMaps?.cgMap || Object.fromEntries((await all('caregivers')).map((c) => [c.id, c]));
  const p = profileMap[a.elderly_id];
  const eu = p ? userMap[p.user_id] : null;
  const reporter = a.reported_by ? userMap[a.reported_by] : null;
  const cg = a.assigned_caregiver_id ? cgMap[a.assigned_caregiver_id] : null;
  const cgu = cg ? userMap[cg.user_id] : null;
  const ackUser = a.acknowledged_by ? userMap[a.acknowledged_by] : null;
  const resUser = a.resolved_by ? userMap[a.resolved_by] : null;
  const closeUser = a.closed_by ? userMap[a.closed_by] : null;
  const deliveries = (ctxMaps?.deliveriesByAlert?.get(a.id) || await all('emergency_notifications', { alert_id: a.id }))
    .slice()
    .sort((x, y) => Number(x.priority || 99) - Number(y.priority || 99));

  const ackMins = minutesBetween(a.created_at, a.acknowledged_at);
  const resMins = minutesBetween(a.created_at, a.resolved_at);

  return {
    ...a,
    reference_code: a.reference_code || `EMG-${String(a.id).slice(0, 8).toUpperCase()}`,
    category: a.category || a.alert_type || 'SOS',
    priority: a.priority || 'urgent',
    is_active: isEmergencyActive(a.status),
    elderly_name: eu?.name || '',
    elderly_phone: eu?.phone || '',
    address: p?.address || '',
    blood_group: p?.blood_group || '',
    emergency_notes: p?.emergency_notes || '',
    reported_by_name: reporter?.name || eu?.name || '',
    reported_by_role: reporter?.role || '',
    assigned_caregiver_name: cgu?.name || '',
    assigned_caregiver_availability: cg?.availability || '',
    acknowledged_by_name: ackUser?.name || '',
    resolved_by_name: resUser?.name || '',
    closed_by_name: closeUser?.name || '',
    location_shared: a.location_shared === 'true',
    escalated: a.escalated === 'true',
    escalation_level: Number(a.escalation_level || 0),
    response_time_minutes: ackMins !== null ? Number(ackMins.toFixed(1)) : null,
    resolution_time_minutes: resMins !== null ? Number(resMins.toFixed(1)) : null,
    deliveries,
  };
}

// ---------- Escalation rules (admin manages; coordinator reads) ----------
r.get('/emergency/escalation-rules', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const rules = await ensureEscalationRules();
  res.json({ rules: rules.sort((a, b) => Number(a.unacknowledged_minutes) - Number(b.unacknowledged_minutes)) });
}));

r.post('/emergency/escalation-rules', roles('admin'), wrap(async (req, res) => {
  const err = requireFields(req.body, ['name', 'unacknowledged_minutes', 'escalate_to_role']);
  if (err) return res.status(400).json({ error: err });
  const mins = Number(req.body.unacknowledged_minutes);
  if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
    return res.status(400).json({ error: 'unacknowledged_minutes must be between 1 and 1440' });
  }
  const targetRole = String(req.body.escalate_to_role);
  if (!['coordinator', 'admin'].includes(targetRole)) {
    return res.status(400).json({ error: 'escalate_to_role must be coordinator or admin' });
  }
  const rule = await insert('escalation_rules', {
    name: String(req.body.name).trim().slice(0, 120),
    category: String(req.body.category || 'all'),
    priority: String(req.body.priority || 'all'),
    unacknowledged_minutes: String(Math.round(mins)),
    escalate_to_role: targetRole,
    notify_backup_staff: req.body.notify_backup_staff === false || req.body.notify_backup_staff === 'false' ? 'false' : 'true',
    is_active: req.body.is_active === false || req.body.is_active === 'false' ? 'false' : 'true',
  });
  await audit(req.user.id, 'escalation_rule_create', 'escalation_rules', rule.id, { name: rule.name, mins: rule.unacknowledged_minutes });
  res.status(201).json({ rule });
}));

r.patch('/emergency/escalation-rules/:id', roles('admin'), wrap(async (req, res) => {
  const old = await get('escalation_rules', req.params.id);
  if (!old) return res.status(404).json({ error: 'Escalation rule not found' });
  const patchData = {};
  if (req.body.name !== undefined) patchData.name = String(req.body.name).trim().slice(0, 120);
  if (req.body.category !== undefined) patchData.category = String(req.body.category);
  if (req.body.priority !== undefined) patchData.priority = String(req.body.priority);
  if (req.body.unacknowledged_minutes !== undefined) {
    const mins = Number(req.body.unacknowledged_minutes);
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
      return res.status(400).json({ error: 'unacknowledged_minutes must be between 1 and 1440' });
    }
    patchData.unacknowledged_minutes = String(Math.round(mins));
  }
  if (req.body.escalate_to_role !== undefined) {
    if (!['coordinator', 'admin'].includes(String(req.body.escalate_to_role))) {
      return res.status(400).json({ error: 'escalate_to_role must be coordinator or admin' });
    }
    patchData.escalate_to_role = String(req.body.escalate_to_role);
  }
  if (req.body.notify_backup_staff !== undefined) {
    patchData.notify_backup_staff = req.body.notify_backup_staff === true || req.body.notify_backup_staff === 'true' ? 'true' : 'false';
  }
  if (req.body.is_active !== undefined) {
    patchData.is_active = req.body.is_active === true || req.body.is_active === 'true' ? 'true' : 'false';
  }
  const rule = await update('escalation_rules', old.id, patchData);
  await audit(req.user.id, 'escalation_rule_update', 'escalation_rules', rule.id, { name: rule.name, is_active: rule.is_active });
  res.json({ rule });
}));

// ---------- Emergency Dashboard Analytics (real measured metrics only) ----------
r.get('/emergency/analytics', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const alerts = await all('emergency_alerts');
  const byStatus = { New: 0, Active: 0, Acknowledged: 0, Assigned: 0, Responding: 0, Resolved: 0, Closed: 0, Cancelled: 0 };
  const byCategory = {};
  const byPriority = { low: 0, normal: 0, high: 0, urgent: 0 };
  const ackSamples = [];
  const resSamples = [];

  for (const a of alerts) {
    byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    const cat = a.category || a.alert_type || 'SOS';
    byCategory[cat] = (byCategory[cat] || 0) + 1;
    const pr = a.priority || 'urgent';
    byPriority[pr] = (byPriority[pr] || 0) + 1;
    const ackM = minutesBetween(a.created_at, a.acknowledged_at);
    if (ackM !== null) ackSamples.push(ackM);
    const resM = minutesBetween(a.created_at, a.resolved_at);
    if (resM !== null) resSamples.push(resM);
  }

  // Last 6 months trends (UTC YYYY-MM)
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  const monthlyMap = Object.fromEntries(months.map((m) => [m, 0]));
  for (const a of alerts) {
    const m = String(a.created_at || '').slice(0, 7);
    if (m in monthlyMap) monthlyMap[m]++;
  }

  const avg = (arr) => (arr.length ? Number((arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(1)) : null);
  const activeCount = alerts.filter((a) => isEmergencyActive(a.status)).length;
  const unacknowledgedCount = alerts.filter((a) => ['New', 'Active'].includes(a.status) && !a.acknowledged_at).length;
  const resolvedCount = alerts.filter((a) => ['Resolved', 'Closed'].includes(a.status)).length;

  res.json({
    analytics: {
      generated_at: new Date().toISOString(),
      total: alerts.length,
      active: activeCount,
      unacknowledged: unacknowledgedCount,
      resolved: resolvedCount,
      escalated: alerts.filter((a) => a.escalated === 'true').length,
      by_status: byStatus,
      by_priority: byPriority,
      by_category: Object.entries(byCategory)
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)),
      monthly_trends: months.map((month) => ({ month, count: monthlyMap[month] })),
      avg_acknowledgement_minutes: avg(ackSamples),
      avg_acknowledgement_sample_size: ackSamples.length,
      avg_resolution_minutes: avg(resSamples),
      avg_resolution_sample_size: resSamples.length,
      notes: {
        acknowledgement_metric: ackSamples.length ? `Measured across ${ackSamples.length} acknowledged alert(s).` : 'Unavailable: no alerts have recorded acknowledgement timestamps yet.',
        resolution_metric: resSamples.length ? `Measured across ${resSamples.length} resolved alert(s).` : 'Unavailable: no alerts have recorded resolution timestamps yet.',
        emergency_services_notice: 'In-app and email alerts coordinate care staff and family. They do not replace emergency services.',
      },
    },
  });
}));

// ---------- Automated escalation check (coordinator/admin) ----------
r.post('/emergency/escalations/run', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const rules = (await ensureEscalationRules()).filter((x) => x.is_active === 'true');
  const alerts = await all('emergency_alerts');
  const nowMs = Date.now();
  const existingLogs = await all('escalation_logs');
  const escalated = [];

  for (const a of alerts) {
    if (!['New', 'Active'].includes(a.status) || a.acknowledged_at) continue;
    const ageMinutes = (nowMs - new Date(a.created_at).getTime()) / 60000;
    const alertCat = a.category || a.alert_type || 'SOS';
    const alertPriority = a.priority || 'urgent';

    for (const rule of rules) {
      if (rule.category !== 'all' && rule.category !== alertCat) continue;
      if (rule.priority !== 'all' && rule.priority !== alertPriority) continue;
      const threshold = Number(rule.unacknowledged_minutes || 10);
      if (ageMinutes < threshold) continue;

      const alreadyRun = existingLogs.some((l) => l.alert_id === a.id && l.rule_id === rule.id);
      if (alreadyRun) continue;

      const nextLevel = Number(a.escalation_level || 0) + 1;
      const rolesToNotify = rule.notify_backup_staff === 'true'
        ? [...new Set([rule.escalate_to_role, 'admin', 'coordinator'])]
        : [rule.escalate_to_role];
      const msg = `Escalation rule "${rule.name}" triggered: emergency ${a.reference_code || a.id} unacknowledged for ${Math.floor(ageMinutes)} min (threshold: ${threshold} min). Note: In-app/email alert does not dispatch emergency services.`;

      const dispatch = await dispatchToRoles({
        roleList: rolesToNotify,
        type: 'emergency_escalated',
        title: `ESCALATED EMERGENCY (${alertCat})`,
        message: msg,
        priority: 'emergency',
        refType: 'emergency_alerts',
        refId: a.id,
        referenceCode: a.reference_code || '',
        dedupeKey: `emg-esc:${a.id}:${rule.id}`,
        attemptEmail: true,
        forceEmail: true,
      });

      const logRow = await insert('escalation_logs', {
        alert_id: a.id,
        rule_id: rule.id,
        escalation_level: String(nextLevel),
        target_role: rolesToNotify.join(','),
        notified_count: String(dispatch.created),
        status: dispatch.created > 0 ? 'triggered' : 'no_recipients',
        message: msg,
      });
      existingLogs.push(logRow);

      await update('emergency_alerts', a.id, {
        escalated: 'true',
        escalation_level: String(nextLevel),
        last_escalated_at: new Date().toISOString(),
      });
      a.escalation_level = String(nextLevel);
      await addEvent(a.id, req.user.id, 'escalated', {
        previousStatus: a.status,
        newStatus: a.status,
        message: msg,
        metadata: { rule_id: rule.id, level: nextLevel, notified: dispatch.created },
      });
      await audit(req.user.id, 'emergency_escalate', 'emergency_alerts', a.id, { rule: rule.name, level: nextLevel });
      escalated.push({ alert_id: a.id, reference_code: a.reference_code, rule_name: rule.name, level: nextLevel, notified: dispatch.created });
    }
  }

  res.json({
    message: escalated.length ? `${escalated.length} escalation(s) triggered.` : 'No emergencies required escalation.',
    escalated_count: escalated.length,
    escalated,
  });
}));

// ---------- List emergencies (strictly scoped by role/ownership) ----------
r.get('/emergency', wrap(async (req, res) => {
  const [raw, users, profiles, caregivers, allDeliveries] = await Promise.all([
    all('emergency_alerts'),
    all('users'),
    all('elderly_profiles'),
    all('caregivers'),
    all('emergency_notifications'),
  ]);
  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const profileMap = Object.fromEntries(profiles.map((p) => [p.id, p]));
  const cgMap = Object.fromEntries(caregivers.map((c) => [c.id, c]));
  const deliveriesByAlert = new Map();
  for (const d of allDeliveries) {
    if (!deliveriesByAlert.has(d.alert_id)) deliveriesByAlert.set(d.alert_id, []);
    deliveriesByAlert.get(d.alert_id).push(d);
  }

  let rows = raw;
  if (!isStaff(req.user)) {
    const ctx = (await elderlyContext(req.user)) || [];
    if (req.user.role === 'caregiver') {
      const cg = await caregiverOf(req.user);
      rows = rows.filter((a) => (cg && a.assigned_caregiver_id === cg.id) || ctx.includes(a.elderly_id));
    } else {
      rows = rows.filter((a) => ctx.includes(a.elderly_id));
    }
  }

  if (req.query.status === 'active') rows = rows.filter((a) => isEmergencyActive(a.status));
  else if (req.query.status) rows = rows.filter((a) => a.status === req.query.status);
  if (req.query.category) rows = rows.filter((a) => (a.category || a.alert_type) === req.query.category);
  if (req.query.priority) rows = rows.filter((a) => (a.priority || 'urgent') === req.query.priority);
  if (req.query.date_from) rows = rows.filter((a) => String(a.created_at || '').slice(0, 10) >= String(req.query.date_from).slice(0, 10));
  if (req.query.date_to) rows = rows.filter((a) => String(a.created_at || '').slice(0, 10) <= String(req.query.date_to).slice(0, 10));

  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter((a) => {
      const p = profileMap[a.elderly_id];
      const name = p ? userMap[p.user_id]?.name || '' : '';
      return `${a.reference_code || ''} ${a.category || ''} ${a.alert_type || ''} ${a.description || ''} ${name}`
        .toLowerCase()
        .includes(q);
    });
  }

  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const alerts = await Promise.all(rows.map((a) => enrichAlert(a, { userMap, profileMap, cgMap, deliveriesByAlert })));
  res.json({ alerts });
}));

// ---------- Detailed single emergency (timeline + assignment history + escalations) ----------
r.get('/emergency/:id', wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  if (!(await canReadAlert(req.user, a))) {
    await audit(req.user.id, 'authorization_denied', 'emergency_alerts', a.id, { role: req.user.role });
    return res.status(403).json({ error: 'You do not have permission to view this emergency alert' });
  }

  const [users, profiles, caregivers, events, assignments, escalations, deliveries] = await Promise.all([
    all('users'),
    all('elderly_profiles'),
    all('caregivers'),
    all('emergency_events', { alert_id: a.id }),
    all('emergency_assignments', { alert_id: a.id }),
    all('escalation_logs', { alert_id: a.id }),
    all('emergency_notifications', { alert_id: a.id }),
  ]);
  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const profileMap = Object.fromEntries(profiles.map((p) => [p.id, p]));
  const cgMap = Object.fromEntries(caregivers.map((c) => [c.id, c]));
  const deliveriesByAlert = new Map([[a.id, deliveries]]);

  const enriched = await enrichAlert(a, { userMap, profileMap, cgMap, deliveriesByAlert });
  const contacts = (await all('family_members', { elderly_id: a.elderly_id }))
    .filter((c) => c.is_emergency_contact === 'true')
    .sort((x, y) => Number(x.priority || 99) - Number(y.priority || 99));

  res.json({
    alert: enriched,
    contacts,
    events: events
      .sort((x, y) => String(x.created_at || '').localeCompare(String(y.created_at || '')))
      .map((e) => ({ ...e, actor_name: userMap[e.actor_id]?.name || 'System', actor_role: userMap[e.actor_id]?.role || '' })),
    assignments: assignments
      .sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')))
      .map((asg) => {
        const cg = cgMap[asg.caregiver_id];
        return {
          ...asg,
          caregiver_name: cg ? userMap[cg.user_id]?.name || '' : '',
          assigned_by_name: userMap[asg.assigned_by]?.name || '',
        };
      }),
    escalations: escalations.sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || ''))),
  });
}));

// ---------- Create emergency SOS ----------
r.post(
  '/emergency',
  rateLimit({ windowMs: 60 * 1000, max: 30 }, (req) => `sos:${req.user.id}`),
  roles('elderly', 'family', 'admin', 'coordinator'),
  wrap(async (req, res) => {
    const err = requireFields(req.body, ['elderly_id']);
    if (err) return res.status(400).json({ error: err });
    if (!(await canManageElderly(req.user, req.body.elderly_id))) {
      await audit(req.user.id, 'authorization_denied', 'emergency_alerts', req.body.elderly_id, { role: req.user.role, reason: 'sos_unlinked_profile' });
      return res.status(403).json({ error: 'Not allowed' });
    }

    const category = EMERGENCY_CATEGORIES.includes(req.body.category)
      ? req.body.category
      : EMERGENCY_CATEGORIES.includes(req.body.alert_type)
      ? req.body.alert_type
      : 'SOS';
    const alertType = String(req.body.alert_type || category || 'SOS').slice(0, 50);
    const priority = EMERGENCY_PRIORITIES.includes(String(req.body.priority || '').toLowerCase())
      ? String(req.body.priority).toLowerCase()
      : 'urgent';
    const description = String(req.body.description || 'Emergency help requested from SOS button.').trim().slice(0, 1000);
    const locationShared = req.body.location_shared === true || req.body.location_shared === 'true';
    const locationLat = locationShared && req.body.location_lat !== undefined && req.body.location_lat !== null ? String(req.body.location_lat).slice(0, 32) : null;
    const locationLng = locationShared && req.body.location_lng !== undefined && req.body.location_lng !== null ? String(req.body.location_lng).slice(0, 32) : null;
    const locationText = req.body.location_text ? String(req.body.location_text).trim().slice(0, 300) : null;

    const refCode = await uniqueReference();

    // 1. Record emergency FIRST (never block recording on notification failure)
    const alert = await insert('emergency_alerts', {
      reference_code: refCode,
      elderly_id: req.body.elderly_id,
      reported_by: req.user.id,
      category,
      alert_type: alertType,
      priority,
      description,
      location_text: locationText,
      location_lat: locationLat,
      location_lng: locationLng,
      location_shared: locationShared ? 'true' : 'false',
      status: 'New',
      escalated: 'false',
      escalation_level: '0',
    });

    await addEvent(alert.id, req.user.id, 'created', {
      newStatus: 'New',
      message: `${category} emergency reported (${refCode}): ${description}`,
      metadata: { category, priority, location_shared: locationShared },
    });

    // 2. Record emergency contact notifications in priority order
    const contacts = (await all('family_members', { elderly_id: req.body.elderly_id }))
      .filter((c) => c.is_emergency_contact === 'true')
      .sort((a, b) => Number(a.priority || 99) - Number(b.priority || 99));
    for (const c of contacts) {
      await insert('emergency_notifications', {
        alert_id: alert.id,
        family_member_id: c.id,
        contact_name: c.name,
        phone: c.phone,
        priority: c.priority,
        delivery_status: c.user_id ? 'in-app notification queued' : 'recorded - no app account',
      });
    }

    // 3. Dispatch notifications (in-app + optional email tracking)
    const famIds = await familyUserIds(req.body.elderly_id);
    const cgIds = await assignedCaregiverUserIds(req.body.elderly_id);
    const staffUsers = (await all('users')).filter((u) => ['coordinator', 'admin'].includes(u.role) && u.status === 'active').map((u) => u.id);

    const famDispatch = await dispatchNotification({
      userIds: famIds,
      type: 'emergency',
      title: `EMERGENCY ${category} (${refCode})`,
      message: description,
      priority: 'emergency',
      refType: 'emergency_alerts',
      refId: alert.id,
      referenceCode: refCode,
      dedupeKey: `emg-new:${alert.id}`,
      attemptEmail: true,
    });
    const staffDispatch = await dispatchNotification({
      userIds: staffUsers,
      type: 'emergency',
      title: `EMERGENCY ${category} (${refCode})`,
      message: description,
      priority: 'emergency',
      refType: 'emergency_alerts',
      refId: alert.id,
      referenceCode: refCode,
      dedupeKey: `emg-new:${alert.id}`,
      attemptEmail: true,
    });
    const cgDispatch = await dispatchNotification({
      userIds: cgIds,
      type: 'emergency',
      title: `EMERGENCY ${category} (${refCode})`,
      message: description,
      priority: 'emergency',
      refType: 'emergency_alerts',
      refId: alert.id,
      referenceCode: refCode,
      dedupeKey: `emg-new:${alert.id}`,
      attemptEmail: true,
    });

    // Update contact delivery rows honestly with actual in-app outcome
    const allCreatedUserIds = new Set(
      [...famDispatch.deliveries, ...staffDispatch.deliveries, ...cgDispatch.deliveries]
        .filter((d) => d.channel === 'in-app' && d.status === 'delivered')
        .map((d) => d.user_id)
    );
    const savedNotifs = await all('emergency_notifications', { alert_id: alert.id });
    for (const sn of savedNotifs) {
      const contact = contacts.find((c) => c.id === sn.family_member_id);
      if (contact?.user_id && allCreatedUserIds.has(contact.user_id)) {
        await update('emergency_notifications', sn.id, { delivery_status: 'in-app notification delivered' });
      }
    }

    const totalInApp = famDispatch.created + staffDispatch.created + cgDispatch.created;
    const totalEmailAccepted = famDispatch.email_accepted + staffDispatch.email_accepted + cgDispatch.email_accepted;
    const totalEmailFailed = famDispatch.email_failed + staffDispatch.email_failed + cgDispatch.email_failed;

    await audit(req.user.id, 'sos', 'emergency_alerts', alert.id, {
      reference_code: refCode,
      category,
      priority,
      in_app_delivered: totalInApp,
      email_accepted: totalEmailAccepted,
      email_failed: totalEmailFailed,
    });

    res.status(201).json({
      alert: await enrichAlert(alert),
      delivery_summary: {
        in_app_delivered: totalInApp,
        email_accepted_by_provider: totalEmailAccepted,
        email_failed: totalEmailFailed,
        email_service: getEmailServiceStatus(),
        emergency_services_notice: 'Alert recorded and care contacts notified. This system does not automatically dispatch emergency services.',
      },
    });
  })
);

// ---------- Acknowledge emergency (coordinator / admin) ----------
r.patch('/emergency/:id/acknowledge', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  if (!isEmergencyActive(a.status)) {
    return res.status(400).json({ error: `Cannot acknowledge an alert in ${a.status} status` });
  }
  const nowIso = new Date().toISOString();
  const nextStatus = ['New', 'Active'].includes(a.status) ? 'Acknowledged' : a.status;
  const out = await update('emergency_alerts', a.id, {
    status: nextStatus,
    acknowledged_at: a.acknowledged_at || nowIso,
    acknowledged_by: a.acknowledged_by || req.user.id,
  });
  await addEvent(a.id, req.user.id, 'acknowledged', {
    previousStatus: a.status,
    newStatus: nextStatus,
    message: req.body.note ? String(req.body.note).trim().slice(0, 1000) : `Emergency acknowledged by ${req.user.name}.`,
  });
  await dispatchNotification({
    userIds: [...(await familyUserIds(a.elderly_id)), await elderlyUserId(a.elderly_id)].filter((id) => id && id !== req.user.id),
    type: 'emergency_acknowledged',
    title: 'Emergency acknowledged',
    message: `${a.reference_code || 'Your alert'} has been acknowledged by the care coordination team.`,
    priority: 'high',
    refType: 'emergency_alerts',
    refId: a.id,
    dedupeKey: `emg-ack:${a.id}`,
  });
  await audit(req.user.id, 'emergency_acknowledge', 'emergency_alerts', a.id, { status: nextStatus });
  res.json({ alert: await enrichAlert(out) });
}));

// ---------- Assign or reassign caregiver (coordinator / admin) ----------
r.post('/emergency/:id/assign', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const err = requireFields(req.body, ['caregiver_id']);
  if (err) return res.status(400).json({ error: err });
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  if (!isEmergencyActive(a.status)) {
    return res.status(400).json({ error: `Cannot assign caregiver to an alert in ${a.status} status` });
  }
  const cg = await get('caregivers', String(req.body.caregiver_id));
  if (!cg) return res.status(404).json({ error: 'Caregiver not found' });
  const cgUser = await get('users', cg.user_id);
  if (cg.status !== 'approved' || cgUser?.status !== 'active' || cgUser?.role !== 'caregiver') {
    return res.status(400).json({ error: 'Caregiver must be approved and active' });
  }

  const nowIso = new Date().toISOString();
  // Mark any previous active assignment as Reassigned
  const prevAssignments = await all('emergency_assignments', { alert_id: a.id });
  for (const pa of prevAssignments) {
    if (['Pending', 'Accepted'].includes(pa.status)) {
      await update('emergency_assignments', pa.id, { status: 'Reassigned' });
    }
  }

  const assignment = await insert('emergency_assignments', {
    alert_id: a.id,
    caregiver_id: cg.id,
    assigned_by: req.user.id,
    status: 'Pending',
  });

  const isReassign = Boolean(a.assigned_caregiver_id);
  const out = await update('emergency_alerts', a.id, {
    assigned_caregiver_id: cg.id,
    assigned_at: nowIso,
    assigned_by: req.user.id,
    acknowledged_at: a.acknowledged_at || nowIso,
    acknowledged_by: a.acknowledged_by || req.user.id,
    status: 'Assigned',
  });

  await addEvent(a.id, req.user.id, isReassign ? 'reassigned' : 'assigned', {
    previousStatus: a.status,
    newStatus: 'Assigned',
    caregiverId: cg.id,
    message: req.body.note
      ? `${isReassign ? 'Reassigned' : 'Assigned'} to ${cgUser.name}. Note: ${String(req.body.note).trim().slice(0, 500)}`
      : `Emergency ${isReassign ? 'reassigned' : 'assigned'} to caregiver ${cgUser.name}.`,
  });

  await dispatchNotification({
    userIds: [cg.user_id],
    type: 'emergency_assigned',
    title: `URGENT: Emergency assigned (${a.reference_code || 'SOS'})`,
    message: `You have been assigned to respond to a ${a.category || 'SOS'} emergency. Please accept or decline with reason immediately.`,
    priority: 'emergency',
    refType: 'emergency_alerts',
    refId: a.id,
    referenceCode: a.reference_code || '',
    dedupeKey: `emg-asg:${assignment.id}`,
    attemptEmail: true,
  });

  await dispatchNotification({
    userIds: [...(await familyUserIds(a.elderly_id)), await elderlyUserId(a.elderly_id)].filter((id) => id && id !== req.user.id),
    type: 'emergency_status',
    title: 'Caregiver assigned to emergency',
    message: `A caregiver (${cgUser.name}) has been assigned to emergency ${a.reference_code || ''}.`,
    priority: 'high',
    refType: 'emergency_alerts',
    refId: a.id,
    dedupeKey: `emg-fam-asg:${assignment.id}`,
  });

  await audit(req.user.id, isReassign ? 'emergency_reassign' : 'emergency_assign', 'emergency_alerts', a.id, {
    caregiver_id: cg.id,
    caregiver_name: cgUser.name,
  });
  res.json({ alert: await enrichAlert(out), assignment });
}));

// ---------- Caregiver accept / decline assignment (with required reason on decline) ----------
r.patch('/emergency/:id/assignment-response', roles('caregiver'), wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  const cg = await caregiverOf(req.user);
  if (!cg || a.assigned_caregiver_id !== cg.id) {
    await audit(req.user.id, 'authorization_denied', 'emergency_alerts', a.id, { reason: 'unassigned_caregiver_response' });
    return res.status(403).json({ error: 'This emergency is not assigned to you' });
  }
  const decision = String(req.body.decision || '').toLowerCase();
  if (!['accept', 'decline'].includes(decision)) {
    return res.status(400).json({ error: 'Decision must be accept or decline' });
  }
  if (decision === 'decline' && !String(req.body.reason || '').trim()) {
    return res.status(400).json({ error: 'A reason is required when declining an emergency assignment' });
  }

  const assignments = await all('emergency_assignments', { alert_id: a.id, caregiver_id: cg.id });
  const currentAsg = assignments.sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')))[0];
  const nowIso = new Date().toISOString();

  if (decision === 'accept') {
    if (currentAsg) {
      await update('emergency_assignments', currentAsg.id, { status: 'Accepted', responded_at: nowIso });
    }
    const out = await update('emergency_alerts', a.id, {
      status: 'Responding',
      responding_at: a.responding_at || nowIso,
    });
    await addEvent(a.id, req.user.id, 'assignment_accepted', {
      previousStatus: a.status,
      newStatus: 'Responding',
      caregiverId: cg.id,
      message: req.body.note
        ? `${req.user.name} accepted the assignment and is responding. ${String(req.body.note).trim().slice(0, 500)}`
        : `${req.user.name} accepted the assignment and is responding.`,
    });
    await dispatchToRoles({
      roleList: ['coordinator', 'admin'],
      type: 'emergency_status',
      title: `Caregiver responding (${a.reference_code || 'SOS'})`,
      message: `${req.user.name} accepted and is responding to emergency ${a.reference_code || a.id}.`,
      priority: 'high',
      refType: 'emergency_alerts',
      refId: a.id,
      dedupeKey: `emg-accept:${a.id}:${currentAsg?.id || nowIso}`,
    });
    await audit(req.user.id, 'emergency_accept', 'emergency_alerts', a.id, { caregiver_id: cg.id });
    return res.json({ alert: await enrichAlert(out) });
  }

  // Decline flow
  const reason = String(req.body.reason).trim().slice(0, 500);
  if (currentAsg) {
    await update('emergency_assignments', currentAsg.id, { status: 'Declined', decline_reason: reason, responded_at: nowIso });
  }
  const out = await update('emergency_alerts', a.id, {
    assigned_caregiver_id: null,
    status: 'Acknowledged',
  });
  await addEvent(a.id, req.user.id, 'assignment_declined', {
    previousStatus: a.status,
    newStatus: 'Acknowledged',
    caregiverId: cg.id,
    message: `${req.user.name} declined assignment. Reason: ${reason}`,
  });
  await dispatchToRoles({
    roleList: ['coordinator', 'admin'],
    type: 'emergency_declined',
    title: `ACTION NEEDED: Emergency declined (${a.reference_code || 'SOS'})`,
    message: `${req.user.name} declined emergency ${a.reference_code || a.id}: ${reason}. Please reassign immediately.`,
    priority: 'emergency',
    refType: 'emergency_alerts',
    refId: a.id,
    dedupeKey: `emg-decline:${a.id}:${currentAsg?.id || nowIso}`,
    attemptEmail: true,
  });
  await audit(req.user.id, 'emergency_decline', 'emergency_alerts', a.id, { caregiver_id: cg.id, reason });
  res.json({ alert: await enrichAlert(out) });
}));

// ---------- Update response status (validated transitions) ----------
r.patch('/emergency/:id/status', roles('caregiver', 'coordinator', 'admin'), wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });

  if (req.user.role === 'caregiver') {
    const cg = await caregiverOf(req.user);
    if (!cg || a.assigned_caregiver_id !== cg.id) {
      return res.status(403).json({ error: 'Only the assigned caregiver can update this emergency' });
    }
    if (req.body.status && !['Responding', 'Resolved'].includes(req.body.status)) {
      return res.status(403).json({ error: 'Caregivers can only update status to Responding or Resolved' });
    }
  }

  const nextStatus = req.body.status ? String(req.body.status) : a.status;
  if (!EMERGENCY_STATUSES.includes(nextStatus)) {
    return res.status(400).json({ error: 'Invalid emergency status' });
  }
  if (nextStatus !== a.status) {
    const allowed = STATUS_TRANSITIONS[a.status] || [];
    const adminReopen = req.user.role === 'admin' && a.status === 'Closed' && nextStatus === 'Acknowledged';
    if (!allowed.includes(nextStatus) && !adminReopen) {
      return res.status(400).json({ error: `Cannot move emergency from ${a.status} to ${nextStatus}` });
    }
  }

  const nowIso = new Date().toISOString();
  const patchData = { status: nextStatus };
  if (nextStatus === 'Acknowledged' && !a.acknowledged_at) { patchData.acknowledged_at = nowIso; patchData.acknowledged_by = req.user.id; }
  if (nextStatus === 'Responding' && !a.responding_at) { patchData.responding_at = nowIso; }
  if (req.body.arrived === true || req.body.arrived === 'true') { patchData.arrived_at = a.arrived_at || nowIso; }
  if (nextStatus === 'Resolved') {
    patchData.resolved_at = a.resolved_at || nowIso;
    patchData.resolved_by = a.resolved_by || req.user.id;
    if (req.body.outcome) patchData.outcome = String(req.body.outcome).trim().slice(0, 1000);
    if (req.body.resolution_summary) patchData.resolution_summary = String(req.body.resolution_summary).trim().slice(0, 2000);
  }
  if (nextStatus === 'Closed') {
    patchData.closed_at = nowIso;
    patchData.closed_by = req.user.id;
    if (req.body.resolution_summary) patchData.resolution_summary = String(req.body.resolution_summary).trim().slice(0, 2000);
  }

  const out = await update('emergency_alerts', a.id, patchData);
  if ((req.body.arrived === true || req.body.arrived === 'true') && a.assigned_caregiver_id) {
    const asgs = await all('emergency_assignments', { alert_id: a.id, caregiver_id: a.assigned_caregiver_id });
    const latest = asgs.sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')))[0];
    if (latest) await update('emergency_assignments', latest.id, { arrived_at: latest.arrived_at || nowIso });
  }

  const msg = req.body.note
    ? String(req.body.note).trim().slice(0, 1000)
    : req.body.arrived
    ? `${req.user.name} marked arrival at the location.`
    : `Status updated from ${a.status} to ${nextStatus}.`;

  await addEvent(a.id, req.user.id, req.body.arrived ? 'arrived' : 'status_changed', {
    previousStatus: a.status,
    newStatus: nextStatus,
    message: msg,
  });

  await audit(req.user.id, 'emergency_status', 'emergency_alerts', a.id, { from: a.status, to: nextStatus, arrived: Boolean(req.body.arrived) });
  res.json({ alert: await enrichAlert(out) });
}));

// ---------- Add response action note ----------
r.post('/emergency/:id/notes', roles('caregiver', 'coordinator', 'admin'), wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  if (!(await canReadAlert(req.user, a))) {
    return res.status(403).json({ error: 'Not allowed to add notes to this emergency' });
  }
  const err = requireFields(req.body, ['message']);
  if (err) return res.status(400).json({ error: err });
  const event = await addEvent(a.id, req.user.id, 'response_note', {
    previousStatus: a.status,
    newStatus: a.status,
    message: String(req.body.message).trim().slice(0, 2000),
  });
  await audit(req.user.id, 'emergency_note', 'emergency_alerts', a.id, 'Response note recorded');
  res.status(201).json({ event: { ...event, actor_name: req.user.name, actor_role: req.user.role } });
}));

// ---------- Manual escalation (coordinator / admin) ----------
r.patch('/emergency/:id/escalate', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  if (!isEmergencyActive(a.status)) {
    return res.status(400).json({ error: 'Only active emergencies can be escalated' });
  }
  const nextLevel = Number(a.escalation_level || 0) + 1;
  const reason = String(req.body.reason || 'Manual escalation requested by coordinator.').trim().slice(0, 1000);
  const nowIso = new Date().toISOString();

  const dispatch = await dispatchToRoles({
    roleList: ['coordinator', 'admin'],
    type: 'emergency_escalated',
    title: `ESCALATED EMERGENCY (Level ${nextLevel}) — ${a.reference_code || 'SOS'}`,
    message: `${reason} (Escalated by ${req.user.name}. Note: Automated alerts do not dispatch emergency services.)`,
    priority: 'emergency',
    refType: 'emergency_alerts',
    refId: a.id,
    referenceCode: a.reference_code || '',
    dedupeKey: `emg-manual-esc:${a.id}:${nextLevel}`,
    attemptEmail: true,
    forceEmail: true,
  });

  await insert('escalation_logs', {
    alert_id: a.id,
    rule_id: null,
    escalation_level: String(nextLevel),
    target_role: 'coordinator,admin',
    notified_count: String(dispatch.created),
    status: 'triggered',
    message: reason,
  });

  const out = await update('emergency_alerts', a.id, {
    escalated: 'true',
    escalation_level: String(nextLevel),
    last_escalated_at: nowIso,
  });
  await addEvent(a.id, req.user.id, 'escalated', {
    previousStatus: a.status,
    newStatus: a.status,
    message: `Manually escalated to level ${nextLevel}: ${reason}`,
  });
  await audit(req.user.id, 'emergency_escalate', 'emergency_alerts', a.id, { level: nextLevel, manual: true });
  res.json({ alert: await enrichAlert(out), notified: dispatch.created });
}));

// ---------- Resolve emergency (backward-compatible path!) ----------
r.patch('/emergency/:id/resolve', roles('caregiver', 'coordinator', 'admin', 'family'), wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  if (!(await canReadAlert(req.user, a))) {
    return res.status(403).json({ error: 'Not allowed to resolve this alert' });
  }
  if (req.user.role === 'caregiver') {
    const cg = await caregiverOf(req.user);
    if (!cg || a.assigned_caregiver_id !== cg.id) {
      await audit(req.user.id, 'authorization_denied', 'emergency_alerts', a.id, { reason: 'unassigned_caregiver_resolve' });
      return res.status(403).json({ error: 'Only the caregiver assigned to this emergency can resolve it' });
    }
  }
  if (['Resolved', 'Closed'].includes(a.status)) {
    return res.status(400).json({ error: 'Alert is already resolved' });
  }
  const nowIso = new Date().toISOString();
  const outcome = String(req.body.outcome || req.body.resolution_summary || 'Help reached and situation is safe.').trim().slice(0, 1000);
  const summary = String(req.body.resolution_summary || outcome).trim().slice(0, 2000);
  const out = await update('emergency_alerts', a.id, {
    status: 'Resolved',
    outcome,
    resolution_summary: summary,
    acknowledged_at: a.acknowledged_at || nowIso,
    acknowledged_by: a.acknowledged_by || req.user.id,
    resolved_at: nowIso,
    resolved_by: req.user.id,
  });

  if (a.assigned_caregiver_id) {
    const asgs = await all('emergency_assignments', { alert_id: a.id, caregiver_id: a.assigned_caregiver_id });
    const latest = asgs.sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')))[0];
    if (latest && ['Pending', 'Accepted'].includes(latest.status)) {
      await update('emergency_assignments', latest.id, { status: 'Completed', completed_at: nowIso });
    }
  }

  await addEvent(a.id, req.user.id, 'resolved', {
    previousStatus: a.status,
    newStatus: 'Resolved',
    message: `Emergency resolved: ${outcome}`,
  });

  await dispatchNotification({
    userIds: [...(await familyUserIds(a.elderly_id)), await elderlyUserId(a.elderly_id)].filter(Boolean),
    type: 'emergency_resolved',
    title: 'Emergency resolved',
    message: `${a.reference_code || 'Emergency alert'} resolved: ${outcome}`,
    priority: 'normal',
    refType: 'emergency_alerts',
    refId: a.id,
    referenceCode: a.reference_code || '',
    dedupeKey: `emg-resolved:${a.id}`,
    attemptEmail: true,
  });
  await audit(req.user.id, 'resolve', 'emergency_alerts', a.id, outcome);
  res.json({ alert: await enrichAlert(out) });
}));

// ---------- Close resolved emergency (coordinator / admin) ----------
r.patch('/emergency/:id/close', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const a = await get('emergency_alerts', req.params.id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  if (a.status !== 'Resolved') {
    return res.status(400).json({ error: 'Only Resolved emergencies can be closed' });
  }
  const summary = String(req.body.resolution_summary || a.resolution_summary || a.outcome || 'Emergency closed after review.').trim().slice(0, 2000);
  const out = await update('emergency_alerts', a.id, {
    status: 'Closed',
    resolution_summary: summary,
    closed_at: new Date().toISOString(),
    closed_by: req.user.id,
  });
  await addEvent(a.id, req.user.id, 'closed', {
    previousStatus: 'Resolved',
    newStatus: 'Closed',
    message: `Emergency closed: ${summary}`,
  });
  await dispatchNotification({
    userIds: [...(await familyUserIds(a.elderly_id)), await elderlyUserId(a.elderly_id)].filter((id) => id && id !== req.user.id),
    type: 'emergency_closed',
    title: 'Emergency case closed',
    message: `${a.reference_code || 'Emergency alert'} has been closed. Summary: ${summary}`,
    priority: 'normal',
    refType: 'emergency_alerts',
    refId: a.id,
    dedupeKey: `emg-closed:${a.id}`,
  });
  await audit(req.user.id, 'emergency_close', 'emergency_alerts', a.id, summary);
  res.json({ alert: await enrichAlert(out) });
}));

export default r;
