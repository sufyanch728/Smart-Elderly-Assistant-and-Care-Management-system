// Centralized notification dispatcher with deduplication, preference enforcement,
// delivery status tracking, failure logging, and retry handling.
//
// Honest delivery policy:
//   - In-app notifications are persisted directly to the database -> delivery_status='delivered'.
//   - Email notifications accepted by SMTP/Resend are recorded as 'accepted_by_provider',
//     NEVER claimed as 'delivered' unless verified by a delivery webhook/callback.
import { all, get, insert, one, update } from './db.js';
import { emailProvider, isEmailConfigured, sendNotificationEmail } from './email.js';
import { logger } from './logger.js';

const DEFAULT_PREFS = {
  request_updates: 'true',
  medication_reminders: 'true',
  appointment_reminders: 'true',
  emergency_alerts: 'true',
  transport_updates: 'true',
  complaint_updates: 'true',
  email_enabled: 'false',
  email_emergency: 'true',
  email_assignments: 'true',
  email_complaints: 'true',
  email_reminders: 'false',
};

const TYPE_TO_PREF = {
  request: 'request_updates',
  request_status: 'request_updates',
  task_assigned: 'request_updates',
  task_status: 'request_updates',
  medication: 'medication_reminders',
  medication_reminder: 'medication_reminders',
  appointment: 'appointment_reminders',
  appointment_reminder: 'appointment_reminders',
  emergency: 'emergency_alerts',
  emergency_acknowledged: 'emergency_alerts',
  emergency_assigned: 'emergency_alerts',
  emergency_declined: 'emergency_alerts',
  emergency_status: 'emergency_alerts',
  emergency_escalated: 'emergency_alerts',
  emergency_resolved: 'emergency_alerts',
  emergency_closed: 'emergency_alerts',
  transport: 'transport_updates',
  transport_assigned: 'transport_updates',
  transport_status: 'transport_updates',
  complaint_submitted: 'complaint_updates',
  complaint_new: 'complaint_updates',
  complaint_assigned: 'complaint_updates',
  complaint_status: 'complaint_updates',
  complaint_resolved: 'complaint_updates',
  complaint_closed: 'complaint_updates',
  complaint_info_requested: 'complaint_updates',
  complaint_reply: 'complaint_updates',
};

const TYPE_TO_EMAIL_PREF = {
  emergency: 'email_emergency',
  emergency_acknowledged: 'email_emergency',
  emergency_assigned: 'email_emergency',
  emergency_declined: 'email_emergency',
  emergency_status: 'email_emergency',
  emergency_escalated: 'email_emergency',
  emergency_resolved: 'email_emergency',
  emergency_closed: 'email_emergency',
  task_assigned: 'email_assignments',
  complaint_submitted: 'email_complaints',
  complaint_new: 'email_complaints',
  complaint_assigned: 'email_complaints',
  complaint_status: 'email_complaints',
  complaint_resolved: 'email_complaints',
  complaint_closed: 'email_complaints',
  complaint_info_requested: 'email_complaints',
  complaint_reply: 'email_complaints',
  medication_reminder: 'email_reminders',
  appointment_reminder: 'email_reminders',
};

const MAX_EMAIL_ATTEMPTS = 3;

export async function getUserNotificationPrefs(userId) {
  let prefs = await one('notification_preferences', { user_id: userId });
  if (!prefs) {
    prefs = await insert('notification_preferences', { user_id: userId, ...DEFAULT_PREFS });
  }
  return { ...DEFAULT_PREFS, ...Object.fromEntries(Object.entries(prefs).filter(([, v]) => v !== null && v !== undefined)) };
}

function shouldSendInApp(type, prefs) {
  // Emergency safety alerts are always created in-app regardless of muted non-critical prefs.
  if (type === 'emergency' || type === 'emergency_escalated' || type === 'emergency_declined') return true;
  const key = TYPE_TO_PREF[type];
  if (!key) return true;
  return prefs[key] !== 'false';
}

function shouldAttemptEmail(type, prefs, forceEmail = false) {
  if (forceEmail) return true;
  if (prefs.email_enabled !== 'true') return false;
  const key = TYPE_TO_EMAIL_PREF[type];
  if (!key) return false;
  return prefs[key] !== 'false';
}

export function getEmailServiceStatus() {
  const provider = emailProvider();
  const configured = isEmailConfigured();
  return {
    configured,
    provider: provider || 'none',
    delivery_guarantee: configured
      ? 'Provider acceptance is tracked separately from verified inbox delivery.'
      : 'Email provider not configured; in-app notifications remain active.',
  };
}

/**
 * Dispatch a notification to one or more users with deduplication and delivery tracking.
 * Returns { created, skipped_duplicates, skipped_preferences, email_accepted, email_failed, email_skipped, deliveries }
 */
export async function dispatchNotification({
  userIds,
  type,
  title,
  message,
  priority = 'normal',
  refType = '',
  refId = '',
  dedupeKey = '',
  referenceCode = '',
  attemptEmail = false,
  forceEmail = false,
}) {
  const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
  const summary = {
    created: 0,
    skipped_duplicates: 0,
    skipped_preferences: 0,
    email_accepted: 0,
    email_failed: 0,
    email_skipped: 0,
    deliveries: [],
  };
  if (!uniqueIds.length) return summary;

  // Duplicate checks below only match rows with this dedupe_key, so only those rows are loaded
  // (instead of the whole notifications / deliveries tables on every dispatch).
  const [existingNotifs, existingDeliveries] = dedupeKey
    ? await Promise.all([all('notifications', { dedupe_key: dedupeKey }), all('notification_deliveries', { dedupe_key: dedupeKey })])
    : [[], []];
  const provider = emailProvider() || 'none';
  const emailReady = isEmailConfigured();

  for (const userId of uniqueIds) {
    const user = await get('users', userId);
    if (!user || user.status === 'inactive') continue;

    const effectiveDedupe = dedupeKey || '';
    const duplicateInApp = effectiveDedupe && existingNotifs.some(
      (n) => n.user_id === userId && n.dedupe_key === effectiveDedupe
    );

    const prefs = await getUserNotificationPrefs(userId);
    let notif = null;

    if (duplicateInApp) {
      summary.skipped_duplicates++;
    } else if (!shouldSendInApp(type, prefs)) {
      summary.skipped_preferences++;
    } else {
      const ts = new Date().toISOString();
      notif = await insert('notifications', {
        user_id: userId,
        type,
        title,
        message,
        channel: 'in-app',
        priority,
        status: 'unread',
        delivery_status: 'delivered',
        dedupe_key: effectiveDedupe || null,
        retry_count: '0',
        last_error: null,
        sent_at: ts,
        ref_type: refType,
        ref_id: refId,
      });
      existingNotifs.push(notif);
      const inAppDelivery = await insert('notification_deliveries', {
        notification_id: notif.id,
        user_id: userId,
        channel: 'in-app',
        provider: 'in-app',
        recipient: user.email || userId,
        priority,
        status: 'delivered',
        attempts: '1',
        max_attempts: '1',
        dedupe_key: effectiveDedupe || null,
        provider_message_id: notif.id,
        error_message: null,
        last_attempt_at: ts,
      });
      summary.created++;
      summary.deliveries.push({
        user_id: userId,
        channel: 'in-app',
        status: 'delivered',
        delivery_id: inAppDelivery.id,
      });
    }

    // Optional email delivery channel (honestly tracked)
    if (attemptEmail && shouldAttemptEmail(type, prefs, forceEmail)) {
      const dupEmail = effectiveDedupe && existingDeliveries.some(
        (d) =>
          d.user_id === userId &&
          d.channel === 'email' &&
          d.dedupe_key === effectiveDedupe &&
          ['accepted_by_provider', 'sent', 'delivered'].includes(d.status)
      );
      if (dupEmail) {
        summary.skipped_duplicates++;
        continue;
      }

      const ts = new Date().toISOString();
      if (!emailReady || !user.email) {
        const reason = !emailReady ? 'Email provider not configured' : 'User has no email address';
        const dRow = await insert('notification_deliveries', {
          notification_id: notif?.id || null,
          user_id: userId,
          channel: 'email',
          provider,
          recipient: user.email || '',
          priority,
          status: 'skipped',
          attempts: '0',
          max_attempts: String(MAX_EMAIL_ATTEMPTS),
          dedupe_key: effectiveDedupe || null,
          provider_message_id: null,
          error_message: reason,
          last_attempt_at: ts,
        });
        summary.email_skipped++;
        summary.deliveries.push({ user_id: userId, channel: 'email', status: 'skipped', reason, delivery_id: dRow.id });
        continue;
      }

      try {
        const result = await sendNotificationEmail({
          to: user.email,
          subject: priority === 'emergency' ? `[EMERGENCY] ${title}` : title,
          title,
          message,
          priority,
          referenceCode,
        });
        const dRow = await insert('notification_deliveries', {
          notification_id: notif?.id || null,
          user_id: userId,
          channel: 'email',
          provider: result.provider,
          recipient: user.email,
          priority,
          status: 'accepted_by_provider',
          attempts: '1',
          max_attempts: String(MAX_EMAIL_ATTEMPTS),
          dedupe_key: effectiveDedupe || null,
          provider_message_id: result.messageId || null,
          error_message: null,
          last_attempt_at: ts,
        });
        summary.email_accepted++;
        summary.deliveries.push({
          user_id: userId,
          channel: 'email',
          status: 'accepted_by_provider',
          provider: result.provider,
          note: result.note,
          delivery_id: dRow.id,
        });
      } catch (e) {
        logger.warn('Notification email delivery failed', {
          userId,
          type,
          provider,
          error: e.message,
        });
        const dRow = await insert('notification_deliveries', {
          notification_id: notif?.id || null,
          user_id: userId,
          channel: 'email',
          provider,
          recipient: user.email,
          priority,
          status: 'failed',
          attempts: '1',
          max_attempts: String(MAX_EMAIL_ATTEMPTS),
          dedupe_key: effectiveDedupe || null,
          provider_message_id: null,
          error_message: String(e.message || 'Email send failed').slice(0, 500),
          last_attempt_at: ts,
        });
        if (notif) {
          await update('notifications', notif.id, {
            retry_count: '1',
            last_error: String(e.message || 'Email send failed').slice(0, 500),
          });
        }
        summary.email_failed++;
        summary.deliveries.push({
          user_id: userId,
          channel: 'email',
          status: 'failed',
          error: e.message,
          delivery_id: dRow.id,
        });
      }
    }
  }

  return summary;
}

export async function dispatchToRoles({ roleList, ...rest }) {
  const users = await all('users');
  const ids = users.filter((u) => roleList.includes(u.role) && u.status === 'active').map((u) => u.id);
  return dispatchNotification({ userIds: ids, ...rest });
}

/**
 * Retry failed email deliveries that have not exceeded max_attempts.
 */
export async function retryFailedEmailDeliveries({ limit = 25, deliveryId = null } = {}) {
  const allDeliveries = await all('notification_deliveries');
  let candidates = allDeliveries.filter(
    (d) =>
      d.channel === 'email' &&
      d.status === 'failed' &&
      Number(d.attempts || 0) < Number(d.max_attempts || MAX_EMAIL_ATTEMPTS)
  );
  if (deliveryId) candidates = candidates.filter((d) => d.id === deliveryId);
  candidates = candidates.slice(0, limit);

  const results = { attempted: 0, accepted: 0, failed: 0, skipped: 0, items: [] };
  if (!candidates.length) return results;

  if (!isEmailConfigured()) {
    results.skipped = candidates.length;
    results.note = 'Email provider is not configured; cannot retry email deliveries.';
    return results;
  }

  for (const d of candidates) {
    results.attempted++;
    const nextAttempts = Number(d.attempts || 0) + 1;
    const notif = d.notification_id ? await get('notifications', d.notification_id) : null;
    const ts = new Date().toISOString();
    try {
      const sent = await sendNotificationEmail({
        to: d.recipient,
        subject: d.priority === 'emergency' ? `[EMERGENCY] ${notif?.title || 'CareConnect Alert'}` : (notif?.title || 'CareConnect Notification'),
        title: notif?.title || 'CareConnect Notification',
        message: notif?.message || 'Please sign in to CareConnect to view this notification.',
        priority: d.priority || 'normal',
      });
      await update('notification_deliveries', d.id, {
        status: 'accepted_by_provider',
        provider: sent.provider,
        provider_message_id: sent.messageId || null,
        attempts: String(nextAttempts),
        error_message: null,
        last_attempt_at: ts,
      });
      if (notif) {
        await update('notifications', notif.id, { retry_count: String(nextAttempts), last_error: null });
      }
      results.accepted++;
      results.items.push({ id: d.id, status: 'accepted_by_provider', attempts: nextAttempts });
    } catch (e) {
      const errMsg = String(e.message || 'Retry failed').slice(0, 500);
      await update('notification_deliveries', d.id, {
        status: 'failed',
        attempts: String(nextAttempts),
        error_message: errMsg,
        last_attempt_at: ts,
      });
      if (notif) {
        await update('notifications', notif.id, { retry_count: String(nextAttempts), last_error: errMsg });
      }
      results.failed++;
      results.items.push({ id: d.id, status: 'failed', attempts: nextAttempts, error: errMsg });
    }
  }
  return results;
}
