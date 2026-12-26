import crypto from 'node:crypto';
import { Router } from 'express';
import { all, get, insert, one, update } from '../db.js';
import {
  audit,
  auth,
  canManageElderly,
  elderlyContext,
  elderlyUserId,
  familyUserIds,
  isStaff,
  notifyUsers,
  pick,
  publicUser,
  requireFields,
  roles,
  wrap,
} from '../shared.js';

const r = Router();
r.use(auth);

export const COMPLAINT_STATUSES = ['Submitted', 'Under Review', 'In Progress', 'Resolved', 'Closed', 'Rejected'];
export const COMPLAINT_PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const DEFAULT_COMPLAINT_CATEGORIES = [
  ['Caregiver Behavior', 'Concerns regarding caregiver conduct, respect, or communication'],
  ['Care Service Quality', 'Concerns about the quality, timeliness, or completeness of care services'],
  ['Medication Assistance', 'Issues related to medication reminders, records, or assistance'],
  ['Appointment Issues', 'Scheduling, coordination, or missed appointment concerns'],
  ['Transportation Problems', 'Delays, cancellations, safety, or accessibility concerns with transport'],
  ['Staff Behavior', 'Concerns about coordinator, administrative, or support staff conduct'],
  ['Technical Issues', 'App bugs, login issues, notification errors, or usability problems'],
  ['Other', 'General complaints not covered by the categories above'],
];

const STATUS_TRANSITIONS = {
  Submitted: ['Under Review', 'In Progress', 'Resolved', 'Rejected', 'Closed'],
  'Under Review': ['In Progress', 'Resolved', 'Rejected', 'Closed'],
  'In Progress': ['Under Review', 'Resolved', 'Rejected', 'Closed'],
  Resolved: ['Closed', 'In Progress'],
  Rejected: ['Closed', 'Under Review'],
  Closed: [],
};

// Caregivers must never automatically gain access to complaints.
const COMPLAINT_ROLES = ['elderly', 'family', 'coordinator', 'admin'];
const STAFF_ROLES = ['coordinator', 'admin'];

// Complaints about staff conduct (coordinators, administrators, support staff) are handled by
// administrators only, so a coordinator can never read or manage a complaint made about them.
export const ADMIN_ONLY_CATEGORY = 'Staff Behavior';
export function isAdminOnlyComplaint(c) {
  return String(c?.category || '').trim().toLowerCase() === ADMIN_ONLY_CATEGORY.toLowerCase();
}
// Staff visibility: admins see everything; coordinators see everything except admin-only complaints.
function staffCanSee(user, c) {
  return user.role === 'admin' || !isAdminOnlyComplaint(c);
}
// The resolution summary is a draft until the complaint is decided; elderly/family see it only then.
const DECIDED_STATUSES = ['Resolved', 'Rejected', 'Closed'];
const MIN_REASON_LENGTH = 5;

function generateReference() {
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `CMP-${day}-${rand}`;
}

async function uniqueReference() {
  for (let i = 0; i < 6; i++) {
    const ref = generateReference();
    if (!(await one('complaints', { complaint_reference: ref }))) return ref;
  }
  return `CMP-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

async function ensureCategories() {
  const existing = await all('complaint_categories');
  if (existing.length) return existing;
  for (const [name, description] of DEFAULT_COMPLAINT_CATEGORIES) {
    await insert('complaint_categories', { name, description, is_active: 'true' });
  }
  return all('complaint_categories');
}

// Deduplicated notification helper: skips recipients who already have a notification
// with the exact same (user_id, ref_type, ref_id) tuple.
async function notifyOnce(userIds, type, title, message, refType, refId) {
  const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
  if (!uniqueIds.length) return;
  // Only rows with this exact ref can match below; load just those when the ref is set.
  const existing = refType && refId
    ? await all('notifications', { ref_type: String(refType), ref_id: String(refId) })
    : await all('notifications');
  const toNotify = uniqueIds.filter(
    (uid) => !existing.some((n) => n.user_id === uid && n.ref_type === refType && n.ref_id === refId)
  );
  if (toNotify.length) {
    await notifyUsers(toNotify, type, title, message, refType, refId);
  }
}

async function canReadComplaint(user, complaint) {
  if (isStaff(user)) return staffCanSee(user, complaint);
  if (!['elderly', 'family'].includes(user.role)) return false;
  if (complaint.submitted_by === user.id) return true;
  const ctx = await elderlyContext(user);
  return Array.isArray(ctx) && ctx.includes(complaint.elderly_profile_id);
}

async function recipientUsersForComplaint(complaint) {
  const eUid = await elderlyUserId(complaint.elderly_profile_id);
  const fUids = await familyUserIds(complaint.elderly_profile_id);
  return [...new Set([complaint.submitted_by, eUid, ...fUids].filter(Boolean))];
}

async function enrichComplaint(c, viewer, userMap = null, profileMap = null) {
  const uMap = userMap || Object.fromEntries((await all('users')).map((u) => [u.id, u]));
  const pMap = profileMap || Object.fromEntries((await all('elderly_profiles')).map((p) => [p.id, p]));
  const profile = pMap[c.elderly_profile_id];
  const elderlyUser = profile ? uMap[profile.user_id] : null;
  const submitter = uMap[c.submitted_by];
  const assignee = c.assigned_to ? uMap[c.assigned_to] : null;

  const base = {
    id: c.id,
    complaint_reference: c.complaint_reference,
    submitted_by: c.submitted_by,
    submitted_by_name: submitter?.name || '',
    submitted_by_role: submitter?.role || '',
    elderly_profile_id: c.elderly_profile_id,
    elderly_name: elderlyUser?.name || '',
    category: c.category,
    subject: c.subject,
    description: c.description,
    related_request_id: c.related_request_id || '',
    related_appointment_id: c.related_appointment_id || '',
    status: c.status,
    priority: c.priority,
    assigned_to: c.assigned_to || '',
    assigned_to_name: assignee?.name || '',
    assigned_to_role: assignee?.role || '',
    resolution_summary: c.resolution_summary || '',
    admin_only: isAdminOnlyComplaint(c),
    resolved_at: c.resolved_at || null,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };

  if (isStaff(viewer)) {
    const acts = await all('complaint_activities', { complaint_id: c.id });
    base.internal_notes_count = acts.filter((a) => a.is_internal === 'true').length;
  } else {
    // Elderly/family see "Care Team", never the individual staff member.
    base.assigned_to = '';
    base.assigned_to_name = assignee ? 'Care Team' : '';
    base.assigned_to_role = '';
    // Draft findings stay hidden until the complaint is resolved, rejected or closed.
    if (!DECIDED_STATUSES.includes(c.status)) base.resolution_summary = '';
  }

  return base;
}

// ---------- Categories ----------
r.get('/complaint-categories', roles(...COMPLAINT_ROLES), wrap(async (req, res) => {
  let cats = await ensureCategories();
  if (!(isStaff(req.user) && req.query.include_inactive === 'true')) {
    cats = cats.filter((c) => c.is_active === 'true');
  }
  cats.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  res.json({ categories: cats });
}));

r.post('/complaint-categories', roles('admin'), wrap(async (req, res) => {
  const err = requireFields(req.body, ['name']);
  if (err) return res.status(400).json({ error: err });
  const name = String(req.body.name).trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Category name is required' });
  const existing = (await ensureCategories()).find((c) => String(c.name).toLowerCase() === name.toLowerCase());
  if (existing) return res.status(409).json({ error: 'A complaint category with that name already exists' });
  const category = await insert('complaint_categories', {
    name,
    description: String(req.body.description || '').trim().slice(0, 300),
    is_active: req.body.is_active === 'false' || req.body.is_active === false ? 'false' : 'true',
  });
  await audit(req.user.id, 'complaint_category_create', 'complaint_categories', category.id, { name });
  res.status(201).json({ category });
}));

r.patch('/complaint-categories/:id', roles('admin'), wrap(async (req, res) => {
  const old = await get('complaint_categories', req.params.id);
  if (!old) return res.status(404).json({ error: 'Complaint category not found' });
  const patch = {};
  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: 'Category name cannot be empty' });
    if (isAdminOnlyComplaint({ category: old.name }) && !isAdminOnlyComplaint({ category: name })) {
      return res.status(400).json({ error: `The "${ADMIN_ONLY_CATEGORY}" category keeps staff complaints admin-only, so it cannot be renamed.` });
    }
    patch.name = name;
  }
  if (req.body.description !== undefined) patch.description = String(req.body.description).trim().slice(0, 300);
  if (req.body.is_active !== undefined) patch.is_active = req.body.is_active === true || req.body.is_active === 'true' ? 'true' : 'false';
  const category = await update('complaint_categories', old.id, patch);
  await audit(req.user.id, 'complaint_category_update', 'complaint_categories', category.id, { name: category.name, is_active: category.is_active });
  res.json({ category });
}));

// ---------- Staff directory for assignment (coordinators + admins only) ----------
r.get('/complaints/staff', roles(...STAFF_ROLES), wrap(async (req, res) => {
  const staff = (await all('users'))
    .filter((u) => STAFF_ROLES.includes(u.role) && u.status === 'active')
    .map(publicUser)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  res.json({ staff });
}));

// ---------- Analytics (admin & coordinator) ----------
r.get('/complaints/analytics', roles(...STAFF_ROLES), wrap(async (req, res) => {
  const rows = await all('complaints');
  const byStatus = { Submitted: 0, 'Under Review': 0, 'In Progress': 0, Resolved: 0, Closed: 0, Rejected: 0 };
  const byCategory = {};
  const byPriority = { low: 0, normal: 0, high: 0, urgent: 0 };
  for (const c of rows) {
    byStatus[c.status] = (byStatus[c.status] || 0) + 1;
    byCategory[c.category] = (byCategory[c.category] || 0) + 1;
    byPriority[c.priority] = (byPriority[c.priority] || 0) + 1;
  }

  // Last 14 days submission and resolution trends (UTC dates)
  const days = [...Array(14)].map((_, i) => new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10));
  const submittedByDay = Object.fromEntries(days.map((d) => [d, 0]));
  const resolvedByDay = Object.fromEntries(days.map((d) => [d, 0]));
  for (const c of rows) {
    const sd = String(c.created_at || '').slice(0, 10);
    if (sd in submittedByDay) submittedByDay[sd]++;
    if (c.resolved_at) {
      const rd = String(c.resolved_at).slice(0, 10);
      if (rd in resolvedByDay) resolvedByDay[rd]++;
    }
  }

  res.json({
    analytics: {
      generated_at: new Date().toISOString(),
      total: rows.length,
      by_status: byStatus,
      by_priority: byPriority,
      by_category: Object.entries(byCategory)
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)),
      submitted_by_day: days.map((date) => ({ date, count: submittedByDay[date] })),
      resolved_by_day: days.map((date) => ({ date, count: resolvedByDay[date] })),
    },
  });
}));

// ---------- List complaints (role-scoped + filtered) ----------
r.get('/complaints', roles(...COMPLAINT_ROLES), wrap(async (req, res) => {
  const [raw, users, profiles] = await Promise.all([all('complaints'), all('users'), all('elderly_profiles')]);
  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const profileMap = Object.fromEntries(profiles.map((p) => [p.id, p]));

  let rows = raw;
  if (!isStaff(req.user)) {
    const ctx = (await elderlyContext(req.user)) || [];
    rows = rows.filter((c) => c.submitted_by === req.user.id || ctx.includes(c.elderly_profile_id));
  } else {
    rows = rows.filter((c) => staffCanSee(req.user, c));
  }

  if (req.query.status) rows = rows.filter((c) => c.status === req.query.status);
  if (req.query.category) rows = rows.filter((c) => c.category === req.query.category);
  if (req.query.priority) rows = rows.filter((c) => c.priority === req.query.priority);
  if (req.query.assigned_to) rows = rows.filter((c) => c.assigned_to === req.query.assigned_to);
  if (req.query.elderly_profile_id) {
    if (!isStaff(req.user)) {
      const ctx = (await elderlyContext(req.user)) || [];
      if (!ctx.includes(String(req.query.elderly_profile_id))) {
        return res.status(403).json({ error: 'Not allowed to view complaints for this elderly profile' });
      }
    }
    rows = rows.filter((c) => c.elderly_profile_id === req.query.elderly_profile_id);
  }
  if (req.query.date_from) {
    const from = String(req.query.date_from).slice(0, 10);
    rows = rows.filter((c) => String(c.created_at || '').slice(0, 10) >= from);
  }
  if (req.query.date_to) {
    const to = String(req.query.date_to).slice(0, 10);
    rows = rows.filter((c) => String(c.created_at || '').slice(0, 10) <= to);
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter((c) => {
      const profile = profileMap[c.elderly_profile_id];
      const elderlyName = profile ? userMap[profile.user_id]?.name || '' : '';
      const submitterName = userMap[c.submitted_by]?.name || '';
      return `${c.complaint_reference} ${c.subject} ${c.description} ${c.category} ${elderlyName} ${submitterName}`
        .toLowerCase()
        .includes(q);
    });
  }

  rows.sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
  const complaints = await Promise.all(rows.map((c) => enrichComplaint(c, req.user, userMap, profileMap)));
  res.json({ complaints });
}));

// ---------- View complaint details (strict internal-note stripping) ----------
r.get('/complaints/:id', roles(...COMPLAINT_ROLES), wrap(async (req, res) => {
  const c = await get('complaints', req.params.id);
  if (!c) return res.status(404).json({ error: 'Complaint not found' });
  if (!(await canReadComplaint(req.user, c))) {
    await audit(req.user.id, 'authorization_denied', 'complaints', c.id, { role: req.user.role, reason: isStaff(req.user) ? 'admin_only_complaint' : 'read_unowned_complaint' });
    return res.status(403).json({ error: 'You do not have permission to view this complaint' });
  }

  const [users, profiles, allActivities] = await Promise.all([
    all('users'),
    all('elderly_profiles'),
    all('complaint_activities', { complaint_id: c.id }),
  ]);
  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const profileMap = Object.fromEntries(profiles.map((p) => [p.id, p]));

  // NEVER expose internal investigation notes to elderly or family users.
  const visibleActivities = (isStaff(req.user)
    ? allActivities
    : allActivities.filter((a) => a.is_internal !== 'true')
  )
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
    .map((a) => ({
      id: a.id,
      complaint_id: a.complaint_id,
      activity_type: a.activity_type,
      is_internal: a.is_internal === 'true',
      previous_status: a.previous_status || '',
      new_status: a.new_status || '',
      // Older "assigned" entries name the staff member; elderly/family see only "the care team".
      message: !isStaff(req.user) && a.activity_type === 'assigned' ? 'Complaint assigned to the care team.' : a.message,
      actor_name: isStaff(req.user)
        ? userMap[a.actor_id]?.name || 'System'
        : a.actor_id === req.user.id
        ? userMap[a.actor_id]?.name || 'You'
        : ['coordinator', 'admin'].includes(userMap[a.actor_id]?.role)
        ? 'Care Team'
        : userMap[a.actor_id]?.name || 'User',
      actor_role: isStaff(req.user) ? userMap[a.actor_id]?.role || '' : undefined,
      created_at: a.created_at,
    }));

  const complaint = await enrichComplaint(c, req.user, userMap, profileMap);
  if (c.related_request_id) {
    const rr = await get('assistance_requests', c.related_request_id);
    if (rr) complaint.related_request = { id: rr.id, category: rr.category, status: rr.status, created_at: rr.created_at };
  }
  if (c.related_appointment_id) {
    const ra = await get('appointments', c.related_appointment_id);
    if (ra) complaint.related_appointment = { id: ra.id, provider: ra.provider, appointment_date: ra.appointment_date, status: ra.status };
  }

  res.json({ complaint, activities: visibleActivities });
}));

// ---------- Submit complaint ----------
r.post('/complaints', roles(...COMPLAINT_ROLES), wrap(async (req, res) => {
  const err = requireFields(req.body, ['category', 'subject', 'description']);
  if (err) return res.status(400).json({ error: err });

  // Elderly users default to their own profile; family members MUST specify/have a linked profile.
  let elderlyProfileId = req.body.elderly_profile_id || '';
  if (!elderlyProfileId && req.user.role === 'elderly') {
    const own = await one('elderly_profiles', { user_id: req.user.id });
    elderlyProfileId = own?.id || '';
  }
  if (!elderlyProfileId) return res.status(400).json({ error: 'Missing required field(s): elderly_profile_id' });

  const profile = await get('elderly_profiles', elderlyProfileId);
  if (!profile) return res.status(404).json({ error: 'Elderly profile not found' });

  if (!(await canManageElderly(req.user, elderlyProfileId))) {
    await audit(req.user.id, 'authorization_denied', 'complaints', elderlyProfileId, { role: req.user.role, reason: 'submit_unlinked_profile' });
    return res.status(403).json({ error: 'You can only submit complaints for your own or linked elderly profile' });
  }

  const cats = await ensureCategories();
  const category = String(req.body.category).trim();
  if (!cats.some((c) => c.name === category && c.is_active === 'true')) {
    return res.status(400).json({ error: 'Invalid or inactive complaint category' });
  }

  const subject = String(req.body.subject).trim().slice(0, 160);
  const description = String(req.body.description).trim().slice(0, 4000);
  if (subject.length < 3) return res.status(400).json({ error: 'Subject must be at least 3 characters' });
  if (description.length < 10) return res.status(400).json({ error: 'Please provide a more detailed description (at least 10 characters)' });

  const priority = req.body.priority ? String(req.body.priority).toLowerCase() : 'normal';
  if (!COMPLAINT_PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Invalid priority' });

  // Validate optional related request & appointment ownership
  let relatedRequestId = null;
  if (req.body.related_request_id) {
    const rr = await get('assistance_requests', String(req.body.related_request_id));
    if (!rr || rr.elderly_id !== elderlyProfileId) {
      return res.status(400).json({ error: 'Related assistance request does not belong to this elderly profile' });
    }
    relatedRequestId = rr.id;
  }

  let relatedAppointmentId = null;
  if (req.body.related_appointment_id) {
    const ra = await get('appointments', String(req.body.related_appointment_id));
    if (!ra || ra.elderly_id !== elderlyProfileId) {
      return res.status(400).json({ error: 'Related appointment does not belong to this elderly profile' });
    }
    relatedAppointmentId = ra.id;
  }

  // Double-click / double-submit guard: the same person sending the same complaint again
  // within 2 minutes is refused instead of creating a duplicate.
  const submitKey = crypto.createHash('sha256').update(`${req.user.id}|${elderlyProfileId}|${subject}|${description}`).digest('hex');
  if (inFlightSubmissions.has(submitKey)) {
    return res.status(409).json({ error: 'This complaint is already being sent. Please wait a moment.', code: 'duplicate_complaint' });
  }
  inFlightSubmissions.add(submitKey);
  try {
    return await createComplaint(req, res, { elderlyProfileId, category, subject, description, priority, relatedRequestId, relatedAppointmentId });
  } finally {
    inFlightSubmissions.delete(submitKey);
  }
}));

// Requests that are being saved right now (same user + same text), so two simultaneous clicks
// cannot both pass the duplicate check before either is written.
const inFlightSubmissions = new Set();

async function createComplaint(req, res, { elderlyProfileId, category, subject, description, priority, relatedRequestId, relatedAppointmentId }) {
  const recentCutoff = Date.now() - 2 * 60 * 1000;
  const dup = (await all('complaints', { submitted_by: req.user.id })).find(
    (x) =>
      x.elderly_profile_id === elderlyProfileId &&
      String(x.subject || '').trim() === subject &&
      String(x.description || '').trim() === description &&
      Date.parse(x.created_at || '') >= recentCutoff
  );
  if (dup) {
    return res.status(409).json({
      error: `This complaint was already sent (reference ${dup.complaint_reference}).`,
      code: 'duplicate_complaint',
      complaint_reference: dup.complaint_reference,
    });
  }

  const complaintRef = await uniqueReference();
  const complaint = await insert('complaints', {
    complaint_reference: complaintRef,
    submitted_by: req.user.id,
    elderly_profile_id: elderlyProfileId,
    category,
    subject,
    description,
    related_request_id: relatedRequestId,
    related_appointment_id: relatedAppointmentId,
    status: 'Submitted',
    priority,
    assigned_to: null,
    resolution_summary: '',
    resolved_at: null,
  });

  await insert('complaint_activities', {
    complaint_id: complaint.id,
    actor_id: req.user.id,
    activity_type: 'submitted',
    is_internal: 'false',
    previous_status: null,
    new_status: 'Submitted',
    message: `Complaint submitted under ${category} (${complaintRef}).`,
  });

  // Notify submitter confirmation + active coordinators/admins (deduplicated)
  const staffIds = (await all('users'))
    .filter((u) => STAFF_ROLES.includes(u.role) && u.status === 'active' && staffCanSee(u, complaint))
    .map((u) => u.id);

  await notifyOnce(
    [req.user.id],
    'complaint_submitted',
    'Complaint submitted',
    `Your complaint "${subject}" has been recorded with reference ${complaintRef}.`,
    'complaints',
    `${complaint.id}:submitted`
  );
  await notifyOnce(
    staffIds.filter((id) => id !== req.user.id),
    'complaint_new',
    'New complaint received',
    `${complaintRef} (${category}): ${subject}`,
    'complaints',
    `${complaint.id}:new`
  );

  await audit(req.user.id, 'complaint_create', 'complaints', complaint.id, {
    reference: complaintRef,
    category,
    priority,
  });

  return res.status(201).json({ complaint: await enrichComplaint(complaint, req.user) });
}

// ---------- Manage complaint: assign, update status, priority, resolution (coordinator & admin only) ----------
r.patch('/complaints/:id', roles(...STAFF_ROLES), wrap(async (req, res) => {
  const c = await get('complaints', req.params.id);
  if (!c) return res.status(404).json({ error: 'Complaint not found' });
  if (!staffCanSee(req.user, c)) {
    await audit(req.user.id, 'authorization_denied', 'complaints', c.id, { role: req.user.role, reason: 'admin_only_complaint' });
    return res.status(403).json({ error: 'Complaints about staff conduct are handled by administrators only' });
  }

  const patchData = {};
  const activityLogs = [];
  const nextStatus = req.body.status !== undefined ? String(req.body.status) : c.status;

  if (req.body.status !== undefined) {
    if (!COMPLAINT_STATUSES.includes(nextStatus)) return res.status(400).json({ error: 'Invalid complaint status' });
    if (nextStatus !== c.status) {
      const allowed = STATUS_TRANSITIONS[c.status] || [];
      // Allow admin to reopen Closed complaints to Under Review if needed
      const adminReopen = req.user.role === 'admin' && c.status === 'Closed' && nextStatus === 'Under Review';
      if (!allowed.includes(nextStatus) && !adminReopen) {
        return res.status(400).json({ error: `Cannot move complaint from ${c.status} to ${nextStatus}` });
      }
      patchData.status = nextStatus;
      if (nextStatus === 'Resolved' || nextStatus === 'Closed') {
        if (!c.resolved_at) patchData.resolved_at = new Date().toISOString();
      }
      if (nextStatus === 'In Progress' || nextStatus === 'Under Review') {
        if (c.status === 'Resolved' || c.status === 'Closed') patchData.resolved_at = null;
      }
    }
  }

  if (req.body.priority !== undefined) {
    const p = String(req.body.priority).toLowerCase();
    if (!COMPLAINT_PRIORITIES.includes(p)) return res.status(400).json({ error: 'Invalid priority' });
    if (p !== c.priority) patchData.priority = p;
  }

  let newAssignee = null;
  if (req.body.assigned_to !== undefined) {
    const targetId = req.body.assigned_to === '' || req.body.assigned_to === null ? null : String(req.body.assigned_to);
    if (targetId) {
      const staff = await get('users', targetId);
      if (!staff || !STAFF_ROLES.includes(staff.role) || staff.status !== 'active') {
        return res.status(400).json({ error: 'Assignee must be an active coordinator or administrator' });
      }
      if (!staffCanSee(staff, c)) {
        return res.status(400).json({ error: 'Complaints about staff conduct can only be assigned to an administrator' });
      }
      newAssignee = staff;
    }
    if ((targetId || '') !== (c.assigned_to || '')) {
      patchData.assigned_to = targetId;
    }
  }

  if (req.body.resolution_summary !== undefined) {
    patchData.resolution_summary = String(req.body.resolution_summary).trim().slice(0, 3000);
  }

  // Resolving, rejecting, or closing an undecided complaint needs a reason the elderly person can read.
  if (patchData.status) {
    const needsReason =
      ['Resolved', 'Rejected'].includes(patchData.status) ||
      (patchData.status === 'Closed' && !['Resolved', 'Rejected'].includes(c.status));
    const reason = patchData.resolution_summary !== undefined ? patchData.resolution_summary : String(c.resolution_summary || '').trim();
    if (needsReason && reason.length < MIN_REASON_LENGTH) {
      return res.status(400).json({
        error: `Please write a resolution summary or reason (at least ${MIN_REASON_LENGTH} characters) before marking this complaint ${patchData.status}. The elderly person and family will see it.`,
        code: 'reason_required',
      });
    }
  }

  if (!Object.keys(patchData).length) {
    return res.json({ complaint: await enrichComplaint(c, req.user) });
  }

  const out = await update('complaints', c.id, patchData);
  const recipients = await recipientUsersForComplaint(out);
  const noteMsg = req.body.public_message ? String(req.body.public_message).trim().slice(0, 1000) : '';

  if (patchData.assigned_to !== undefined && newAssignee) {
    await insert('complaint_activities', {
      complaint_id: c.id,
      actor_id: req.user.id,
      activity_type: 'assigned',
      is_internal: 'false',
      previous_status: c.status,
      new_status: out.status,
      message: `Complaint assigned to care team (${newAssignee.name}).`,
    });
    await notifyOnce(
      [newAssignee.id],
      'complaint_assigned',
      'Complaint assigned to you',
      `Complaint ${c.complaint_reference} (${c.category}): ${c.subject}`,
      'complaints',
      `${c.id}:assigned:${newAssignee.id}`
    );
    activityLogs.push(`assigned:${newAssignee.id}`);
  }

  if (patchData.status) {
    const actType =
      patchData.status === 'Resolved'
        ? 'resolved'
        : patchData.status === 'Closed'
        ? 'closed'
        : patchData.status === 'Rejected'
        ? 'rejected'
        : 'status_changed';
    const summaryPart =
      (patchData.status === 'Resolved' || patchData.status === 'Rejected') && out.resolution_summary
        ? ` Summary: ${out.resolution_summary}`
        : '';
    await insert('complaint_activities', {
      complaint_id: c.id,
      actor_id: req.user.id,
      activity_type: actType,
      is_internal: 'false',
      previous_status: c.status,
      new_status: patchData.status,
      message: noteMsg || `Status updated from ${c.status} to ${patchData.status}.${summaryPart}`,
    });

    const titleMap = {
      Resolved: 'Complaint resolved',
      Closed: 'Complaint closed',
      Rejected: 'Complaint status updated',
    };
    const typeMap = {
      Resolved: 'complaint_resolved',
      Closed: 'complaint_closed',
      Rejected: 'complaint_status',
    };
    await notifyOnce(
      recipients.filter((id) => id !== req.user.id),
      typeMap[patchData.status] || 'complaint_status',
      titleMap[patchData.status] || 'Complaint status updated',
      `Complaint ${c.complaint_reference} is now ${patchData.status}.${summaryPart}`,
      'complaints',
      `${c.id}:status:${patchData.status}:${out.updated_at}`
    );
    activityLogs.push(`status:${patchData.status}`);
  }

  await audit(req.user.id, 'complaint_update', 'complaints', c.id, {
    reference: c.complaint_reference,
    changes: Object.keys(patchData).join(','),
    status: out.status,
    priority: out.priority,
  });

  res.json({ complaint: await enrichComplaint(out, req.user) });
}));

// ---------- Add investigation note, action taken, or info request (coordinator & admin only) ----------
r.post('/complaints/:id/activities', roles(...STAFF_ROLES), wrap(async (req, res) => {
  const c = await get('complaints', req.params.id);
  if (!c) return res.status(404).json({ error: 'Complaint not found' });
  if (!staffCanSee(req.user, c)) {
    await audit(req.user.id, 'authorization_denied', 'complaints', c.id, { role: req.user.role, reason: 'admin_only_complaint' });
    return res.status(403).json({ error: 'Complaints about staff conduct are handled by administrators only' });
  }

  const err = requireFields(req.body, ['message']);
  if (err) return res.status(400).json({ error: err });

  const rawType = String(req.body.activity_type || 'internal_note');
  const allowedTypes = ['internal_note', 'action_taken', 'info_requested'];
  if (!allowedTypes.includes(rawType)) {
    return res.status(400).json({ error: 'Invalid activity type' });
  }

  const isInternal = rawType === 'internal_note' || req.body.is_internal === true || req.body.is_internal === 'true';
  // Never allow internal_note to be accidentally marked public.
  const finalInternal = rawType === 'internal_note' ? true : isInternal;
  const message = String(req.body.message).trim().slice(0, 3000);
  if (!message) return res.status(400).json({ error: 'Message cannot be empty' });

  const activity = await insert('complaint_activities', {
    complaint_id: c.id,
    actor_id: req.user.id,
    activity_type: rawType,
    is_internal: finalInternal ? 'true' : 'false',
    previous_status: c.status,
    new_status: c.status,
    message,
  });
  await update('complaints', c.id, { updated_at: new Date().toISOString() });

  // Internal notes NEVER notify elderly or family users!
  if (!finalInternal && rawType === 'info_requested') {
    const recipients = await recipientUsersForComplaint(c);
    await notifyOnce(
      recipients.filter((id) => id !== req.user.id),
      'complaint_info_requested',
      'Additional information requested',
      `Regarding complaint ${c.complaint_reference}: ${message}`,
      'complaints',
      `${c.id}:info:${activity.id}`
    );
  }

  await audit(req.user.id, 'complaint_activity', 'complaints', c.id, {
    reference: c.complaint_reference,
    activity_type: rawType,
    is_internal: String(finalInternal),
  });

  res.status(201).json({
    activity: {
      ...activity,
      is_internal: finalInternal,
      actor_name: req.user.name,
      actor_role: req.user.role,
    },
  });
}));

// ---------- Reply from the elderly person or a linked family member ----------
// Lets them answer "Additional information requested" (or add details) on their own complaint.
r.post('/complaints/:id/replies', roles('elderly', 'family'), wrap(async (req, res) => {
  const c = await get('complaints', req.params.id);
  if (!c) return res.status(404).json({ error: 'Complaint not found' });
  if (!(await canReadComplaint(req.user, c))) {
    await audit(req.user.id, 'authorization_denied', 'complaints', c.id, { role: req.user.role, reason: 'reply_unowned_complaint' });
    return res.status(403).json({ error: 'You do not have permission to reply to this complaint' });
  }
  if (c.status === 'Closed') return res.status(400).json({ error: 'This complaint is closed. Please submit a new complaint if you still need help.' });
  const message = String(req.body?.message || '').trim().slice(0, 2000);
  if (message.length < 2) return res.status(400).json({ error: 'Please write your reply.' });

  const activity = await insert('complaint_activities', {
    complaint_id: c.id,
    actor_id: req.user.id,
    activity_type: 'user_reply',
    is_internal: 'false',
    previous_status: c.status,
    new_status: c.status,
    message,
  });
  await update('complaints', c.id, { updated_at: new Date().toISOString() });

  // Tell the assigned staff member, or (if unassigned) every staff member allowed to see it.
  let staffIds;
  const assignee = c.assigned_to ? await get('users', c.assigned_to) : null;
  if (assignee && assignee.status === 'active' && staffCanSee(assignee, c)) staffIds = [assignee.id];
  else {
    staffIds = (await all('users'))
      .filter((u) => STAFF_ROLES.includes(u.role) && u.status === 'active' && staffCanSee(u, c))
      .map((u) => u.id);
  }
  await notifyOnce(
    staffIds,
    'complaint_reply',
    'Reply on a complaint',
    `New reply on complaint ${c.complaint_reference}.`,
    'complaints',
    `${c.id}:reply:${activity.id}`
  );
  await audit(req.user.id, 'complaint_reply', 'complaints', c.id, { reference: c.complaint_reference });

  res.status(201).json({
    activity: {
      id: activity.id,
      complaint_id: c.id,
      activity_type: 'user_reply',
      is_internal: false,
      message,
      actor_name: req.user.name,
      created_at: activity.created_at,
    },
  });
}));

export default r;
