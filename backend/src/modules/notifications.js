import { Router } from 'express';
import { all, get, insert, one, update } from '../db.js';
import { audit, auth, isStaff, roles, scopeRows, wrap } from '../shared.js';
import {
  dispatchNotification,
  getEmailServiceStatus,
  getUserNotificationPrefs,
  retryFailedEmailDeliveries,
} from '../notificationService.js';
import { nowInAppZone } from '../schedule.js';

const r = Router();
r.use(auth);

const PREF_FIELDS = [
  'request_updates',
  'medication_reminders',
  'appointment_reminders',
  'emergency_alerts',
  'transport_updates',
  'complaint_updates',
  'email_enabled',
  'email_emergency',
  'email_assignments',
  'email_complaints',
  'email_reminders',
];

r.get('/notifications', wrap(async (req, res) => {
  let rows = await all('notifications', { user_id: req.user.id });
  if (req.query.status) rows = rows.filter((n) => n.status === req.query.status);
  if (req.query.priority) rows = rows.filter((n) => (n.priority || 'normal') === req.query.priority);
  if (req.query.type) rows = rows.filter((n) => n.type === req.query.type);
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  res.json({
    notifications: rows,
    unread_count: rows.filter((n) => n.status === 'unread').length,
  });
}));

r.get('/notifications/status', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const deliveries = await all('notification_deliveries');
  const count = (status, channel) => deliveries.filter((d) => (!channel || d.channel === channel) && d.status === status).length;
  res.json({
    email_service: getEmailServiceStatus(),
    delivery_stats: {
      in_app_delivered: count('delivered', 'in-app'),
      email_accepted_by_provider: count('accepted_by_provider', 'email'),
      email_failed: count('failed', 'email'),
      email_skipped: count('skipped', 'email'),
      total: deliveries.length,
    },
  });
}));

r.get('/notifications/history', wrap(async (req, res) => {
  const pageSize = Math.min(Math.max(parseInt(req.query.page_size) || 25, 1), 100);
  let rows = isStaff(req.user) && req.query.scope === 'all'
    ? await all('notifications')
    : await all('notifications', { user_id: req.user.id });
  if (req.query.status) rows = rows.filter((n) => n.status === req.query.status);
  if (req.query.priority) rows = rows.filter((n) => (n.priority || 'normal') === req.query.priority);
  if (req.query.type) rows = rows.filter((n) => n.type === req.query.type);
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) rows = rows.filter((n) => `${n.title} ${n.message} ${n.type}`.toLowerCase().includes(q));
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(parseInt(req.query.page) || 1, 1), pages);
  res.json({ notifications: rows.slice((page - 1) * pageSize, page * pageSize), total, page, page_size: pageSize, pages });
}));

r.get('/notifications/deliveries', wrap(async (req, res) => {
  let rows = isStaff(req.user)
    ? await all('notification_deliveries')
    : await all('notification_deliveries', { user_id: req.user.id });
  if (req.query.channel) rows = rows.filter((d) => d.channel === req.query.channel);
  if (req.query.status) rows = rows.filter((d) => d.status === req.query.status);
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const pageSize = Math.min(Math.max(parseInt(req.query.page_size) || 25, 1), 100);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(parseInt(req.query.page) || 1, 1), pages);
  const users = isStaff(req.user) ? Object.fromEntries((await all('users')).map((u) => [u.id, u])) : {};
  res.json({
    deliveries: rows.slice((page - 1) * pageSize, page * pageSize).map((d) => ({
      ...d,
      user_name: isStaff(req.user) ? users[d.user_id]?.name || '' : undefined,
    })),
    email_service: getEmailServiceStatus(),
    total,
    page,
    page_size: pageSize,
    pages,
  });
}));

r.post('/notifications/retry-failed', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const result = await retryFailedEmailDeliveries({
    limit: Math.min(Math.max(parseInt(req.body?.limit) || 25, 1), 100),
    deliveryId: req.body?.delivery_id || null,
  });
  await audit(req.user.id, 'notification_retry', 'notification_deliveries', req.body?.delivery_id || '', {
    attempted: result.attempted,
    accepted: result.accepted,
    failed: result.failed,
  });
  res.json({ message: result.note || `Retried ${result.attempted} email delivery(s).`, result });
}));

r.patch('/notifications/:id/read', wrap(async (req, res) => {
  const n = await get('notifications', req.params.id);
  if (!n || n.user_id !== req.user.id) return res.status(404).json({ error: 'Notification not found' });
  const ts = new Date().toISOString();
  res.json({ notification: await update('notifications', n.id, { status: 'read', read_at: n.read_at || ts }) });
}));

r.patch('/notifications/:id/unread', wrap(async (req, res) => {
  const n = await get('notifications', req.params.id);
  if (!n || n.user_id !== req.user.id) return res.status(404).json({ error: 'Notification not found' });
  res.json({ notification: await update('notifications', n.id, { status: 'unread', read_at: null }) });
}));

r.post('/notifications/read-all', wrap(async (req, res) => {
  const rows = await all('notifications', { user_id: req.user.id });
  const ts = new Date().toISOString();
  for (const n of rows) {
    if (n.status !== 'read') await update('notifications', n.id, { status: 'read', read_at: ts });
  }
  res.json({ message: 'All notifications marked read' });
}));

r.get('/notification-preferences', wrap(async (req, res) => {
  const prefs = await getUserNotificationPrefs(req.user.id);
  res.json({ preferences: prefs, email_service: getEmailServiceStatus() });
}));

r.put('/notification-preferences', wrap(async (req, res) => {
  let p = await one('notification_preferences', { user_id: req.user.id });
  if (!p) p = await insert('notification_preferences', { user_id: req.user.id });
  const patch = {};
  for (const k of PREF_FIELDS) {
    if (req.body[k] !== undefined) patch[k] = req.body[k] === true || req.body[k] === 'true' ? 'true' : 'false';
  }
  const updated = await update('notification_preferences', p.id, patch);
  res.json({ preferences: await getUserNotificationPrefs(updated.user_id) });
}));

r.get('/reminders', wrap(async (req, res) => {
  const meds = await scopeRows(req.user, await all('medications'));
  const appts = await scopeRows(req.user, await all('appointments'));
  const today = nowInAppZone().date; // Asia/Karachi, like the rest of the scheduling code
  res.json({
    reminders: [
      ...meds.filter((m) => m.reminder_status === 'active').map((m) => ({
        type: 'medication',
        id: m.id,
        title: `Medicine: ${m.name}`,
        detail: `${m.dosage} at ${m.schedule_time}`,
        date: today,
        time: m.schedule_time,
        elderly_id: m.elderly_id,
      })),
      ...appts.filter((a) => !['Cancelled', 'Completed'].includes(a.status) && a.appointment_date >= today).map((a) => ({
        type: 'appointment',
        id: a.id,
        title: `Appointment: ${a.provider}`,
        detail: `${a.location || ''} ${a.reason || ''}`,
        date: a.appointment_date,
        time: a.appointment_time,
        elderly_id: a.elderly_id,
      })),
    ].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)),
  });
}));

// System-wide job: coordinators/admins only. Uses deduplication via notificationService.
r.post('/scheduler/run', roles('coordinator', 'admin'), wrap(async (req, res) => {
  const today = nowInAppZone().date;
  let created = 0;
  let skippedDuplicates = 0;
  const meds = (await all('medications')).filter((m) => m.reminder_status === 'active');
  for (const m of meds) {
    const p = await get('elderly_profiles', m.elderly_id);
    if (!p) continue;
    const ref = `${m.id}:${today}`;
    const result = await dispatchNotification({
      userIds: [p.user_id],
      type: 'medication_reminder',
      title: 'Medication reminder',
      message: `Take ${m.name} (${m.dosage}) at ${m.schedule_time}.`,
      priority: 'normal',
      refType: 'medications',
      refId: ref,
      dedupeKey: `med-rem:${ref}`,
      attemptEmail: true,
    });
    created += result.created;
    skippedDuplicates += result.skipped_duplicates;
  }
  const appts = (await all('appointments')).filter((a) => a.appointment_date === today && !['Cancelled', 'Completed'].includes(a.status));
  for (const a of appts) {
    const p = await get('elderly_profiles', a.elderly_id);
    if (!p) continue;
    const ref = `${a.id}:${today}`;
    const result = await dispatchNotification({
      userIds: [p.user_id],
      type: 'appointment_reminder',
      title: 'Appointment today',
      message: `${a.provider} at ${a.appointment_time}.`,
      priority: 'normal',
      refType: 'appointments',
      refId: ref,
      dedupeKey: `appt-rem:${ref}`,
      attemptEmail: true,
    });
    created += result.created;
    skippedDuplicates += result.skipped_duplicates;
  }
  await audit(req.user.id, 'scheduler_run', 'notifications', '', { created, skipped_duplicates: skippedDuplicates });
  res.json({ message: 'Reminder scheduler completed', created, skipped_duplicates: skippedDuplicates });
}));

export default r;
