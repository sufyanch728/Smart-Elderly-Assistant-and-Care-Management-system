import React, { useState } from 'react';
import { patch, post, put } from '../api.js';
import { Badge, ErrorState, SkeletonRows, fmtDateTime, timeAgo, useData, useToast } from '../ui.jsx';
import { Icon } from './Icons.jsx';
import { EmptyState, SectionCard } from './DashboardShared.jsx';

const IN_APP_PREFS = [
  ['request_updates', 'Assistance request & task updates'],
  ['medication_reminders', 'Medication reminders'],
  ['appointment_reminders', 'Appointment reminders'],
  ['emergency_alerts', 'Emergency alerts (always active for critical SOS)'],
  ['transport_updates', 'Transportation updates'],
  ['complaint_updates', 'Complaint updates'],
];

const EMAIL_PREFS = [
  ['email_enabled', 'Enable email notifications'],
  ['email_emergency', 'Emergency alerts via email'],
  ['email_assignments', 'Caregiver task assignments via email'],
  ['email_complaints', 'Complaint updates via email'],
  ['email_reminders', 'Daily medication & appointment reminders via email'],
];

export function NotificationsCenter({ user, onChanged }) {
  const isStaff = user.role === 'coordinator' || user.role === 'admin';
  const [tab, setTab] = useState('inbox'); // inbox | preferences | deliveries
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [toastNode, toast] = useToast();

  const qs = new URLSearchParams({
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(priorityFilter ? { priority: priorityFilter } : {}),
  }).toString();

  const notifData = useData(`/api/notifications${qs ? `?${qs}` : ''}`);
  const prefsData = useData('/api/notification-preferences');
  const deliveriesData = useData(tab === 'deliveries' ? '/api/notifications/deliveries?page_size=50' : null);

  const p = prefsData.data?.preferences || {};
  const emailSvc = prefsData.data?.email_service;

  async function togglePref(key) {
    try {
      await put('/api/notification-preferences', { [key]: p[key] === 'true' ? 'false' : 'true' });
      prefsData.reload();
      toast('Preference updated.');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function markRead(id) {
    try {
      await patch(`/api/notifications/${id}/read`);
      notifData.reload();
      onChanged?.();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function markUnread(id) {
    try {
      await patch(`/api/notifications/${id}/unread`);
      notifData.reload();
      onChanged?.();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function markAllRead() {
    try {
      await post('/api/notifications/read-all');
      notifData.reload();
      onChanged?.();
      toast('All notifications marked read.');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function retryFailed() {
    try {
      const r = await post('/api/notifications/retry-failed', { limit: 25 });
      toast(r.message);
      deliveriesData.reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      {toastNode}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-brand-forest">Alerts &amp; Notification Center</h2>
          <p className="text-sm text-brand-muted mt-0.5">Manage in-app alerts, email preferences, and delivery history.</p>
        </div>
        <button type="button" className="btn-light btn-small" onClick={markAllRead}>
          <Icon name="checkCircle" className="w-4 h-4" /> Mark all read
        </button>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {[
          { id: 'inbox', label: `Inbox (${notifData.data?.unread_count ?? 0} unread)` },
          { id: 'preferences', label: 'Preferences' },
          { id: 'deliveries', label: isStaff ? 'Delivery Tracking & Retries' : 'My Delivery History' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-xl px-4 py-2 text-sm font-bold border ${
              tab === t.id
                ? 'bg-brand-forest text-white border-brand-forest'
                : 'bg-white text-brand-forest border-brand-border hover:bg-brand-mint/40'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'inbox' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {[
              ['', 'All'],
              ['unread', 'Unread'],
              ['read', 'Read'],
            ].map(([val, lbl]) => (
              <button
                key={val || 'all'}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold border ${
                  statusFilter === val ? 'bg-primary text-white border-primary' : 'bg-white text-brand-forest border-brand-border'
                }`}
              >
                {lbl}
              </button>
            ))}
            <select className="input py-1.5 min-h-[36px] text-xs w-auto" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
              <option value="">All priorities</option>
              <option value="emergency">Emergency</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
            </select>
          </div>

          {notifData.error ? (
            <ErrorState error={notifData.error} onRetry={notifData.reload} />
          ) : !notifData.data ? (
            <SkeletonRows rows={4} />
          ) : !notifData.data.notifications.length ? (
            <EmptyState icon="bell" title="No notifications found" description="New alerts, reminders, and status updates will appear here." />
          ) : (
            <div className="space-y-3">
              {notifData.data.notifications.map((n) => (
                <article
                  key={n.id}
                  className={`card flex flex-col sm:flex-row justify-between gap-3 ${
                    n.priority === 'emergency'
                      ? 'border-l-4 border-l-danger bg-red-50/40'
                      : n.status === 'unread'
                      ? 'border-l-4 border-l-accent'
                      : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="text-base text-brand-forest">{n.title}</b>
                      {n.priority && n.priority !== 'normal' && <Badge>{n.priority}</Badge>}
                      <Badge>{n.status}</Badge>
                    </div>
                    <p className="text-sm text-brand-muted mt-1">{n.message}</p>
                    <p className="text-xs text-brand-muted/80 mt-1.5">
                      {fmtDateTime(n.created_at)} ({timeAgo(n.created_at)}) · {n.type}
                    </p>
                  </div>
                  <div className="flex sm:flex-col items-start sm:items-end gap-2 shrink-0">
                    {n.status === 'unread' ? (
                      <button type="button" className="btn-light btn-small" onClick={() => markRead(n.id)}>Mark read</button>
                    ) : (
                      <button type="button" className="btn-light btn-small" onClick={() => markUnread(n.id)}>Mark unread</button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'preferences' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <SectionCard title="In-App Notification Categories" subtitle="Choose which alerts appear in your CareConnect inbox" icon="bell">
            <div className="space-y-3">
              {IN_APP_PREFS.map(([k, label]) => (
                <label key={k} className="flex items-center gap-3 rounded-xl border border-brand-border/70 p-3 cursor-pointer hover:bg-brand-canvas/50">
                  <input type="checkbox" className="w-5 h-5 accent-emerald-700" checked={p[k] === 'true'} onChange={() => togglePref(k)} />
                  <span className="text-sm font-semibold text-brand-forest">{label}</span>
                </label>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Email Notification Preferences" subtitle="Honest provider status shown below" icon="shield">
            <div className={`rounded-xl border p-3 mb-4 text-xs leading-snug ${emailSvc?.configured ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
              <b>Email provider:</b> {emailSvc?.configured ? `${emailSvc.provider.toUpperCase()} configured` : 'Not configured on server'}
              <p className="mt-1">{emailSvc?.delivery_guarantee || ''}</p>
            </div>
            <div className="space-y-3">
              {EMAIL_PREFS.map(([k, label]) => (
                <label key={k} className="flex items-center gap-3 rounded-xl border border-brand-border/70 p-3 cursor-pointer hover:bg-brand-canvas/50">
                  <input type="checkbox" className="w-5 h-5 accent-emerald-700" checked={p[k] === 'true'} onChange={() => togglePref(k)} />
                  <span className="text-sm font-semibold text-brand-forest">{label}</span>
                </label>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {tab === 'deliveries' && (
        <SectionCard
          title="Delivery Tracking & Failure Log"
          subtitle="Email requests accepted by a provider are marked 'accepted_by_provider' — not claimed as verified inbox delivery."
          icon="activity"
          action={
            isStaff && (
              <button type="button" className="btn-light btn-small" onClick={retryFailed}>
                <Icon name="refresh" className="w-4 h-4" /> Retry Failed Emails
              </button>
            )
          }
        >
          {deliveriesData.error ? (
            <ErrorState error={deliveriesData.error} onRetry={deliveriesData.reload} />
          ) : !deliveriesData.data ? (
            <SkeletonRows rows={5} />
          ) : !deliveriesData.data.deliveries.length ? (
            <EmptyState compact icon="inbox" title="No delivery records yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm min-w-[680px]">
                <thead>
                  <tr className="border-b border-brand-border text-brand-muted">
                    <th className="py-2.5 pr-3">Time</th>
                    {isStaff && <th className="pr-3">User</th>}
                    <th className="pr-3">Channel</th>
                    <th className="pr-3">Provider</th>
                    <th className="pr-3">Status</th>
                    <th className="pr-3">Attempts</th>
                    <th>Error / Note</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveriesData.data.deliveries.map((d) => (
                    <tr key={d.id} className="border-b border-brand-border/50 last:border-0">
                      <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDateTime(d.created_at)}</td>
                      {isStaff && <td className="pr-3">{d.user_name || d.recipient || '—'}</td>}
                      <td className="pr-3 capitalize">{d.channel}</td>
                      <td className="pr-3">{d.provider}</td>
                      <td className="pr-3"><Badge>{d.status}</Badge></td>
                      <td className="pr-3 tabular-nums">{d.attempts}/{d.max_attempts}</td>
                      <td className="text-xs text-brand-muted">{d.error_message || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}

export default NotificationsCenter;
