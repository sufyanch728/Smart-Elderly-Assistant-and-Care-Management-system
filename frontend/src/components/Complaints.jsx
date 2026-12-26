import React, { useEffect, useMemo, useRef, useState } from 'react';
import { patch, post } from '../api.js';
import {
  Badge,
  ErrorState,
  Field,
  Modal,
  Skeleton,
  SkeletonRows,
  fmtDate,
  fmtDateTime,
  timeAgo,
  useData,
  useToast,
} from '../ui.jsx';
import { Icon } from './Icons.jsx';
import {
  EmptyState,
  GreetingBanner,
  KpiCard,
  PriorityBadge,
  SectionCard,
} from './DashboardShared.jsx';

const COMPLAINT_STATUSES = ['Submitted', 'Under Review', 'In Progress', 'Resolved', 'Closed', 'Rejected'];
const PROGRESS_STEPS = ['Submitted', 'Under Review', 'In Progress', 'Resolved', 'Closed'];
const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

const ACTIVITY_LABELS = {
  submitted: 'Submitted',
  status_changed: 'Status updated',
  assigned: 'Assigned',
  action_taken: 'Action taken',
  internal_note: 'Internal note',
  info_requested: 'Information requested',
  user_reply: 'Reply from elderly/family',
  resolved: 'Resolved',
  closed: 'Closed',
  rejected: 'Rejected',
};

const ACTIVITY_ICONS = {
  submitted: 'inbox',
  status_changed: 'activity',
  assigned: 'user',
  action_taken: 'checkCircle',
  internal_note: 'lock',
  info_requested: 'messageSquare',
  user_reply: 'messageSquare',
  resolved: 'check',
  closed: 'shield',
  rejected: 'close',
};

function SafetyNotice({ go }) {
  return (
    <div
      role="note"
      className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-200/80 text-amber-950">
          <Icon name="alert" className="w-5 h-5" />
        </span>
        <div className="text-sm text-amber-950 leading-snug">
          <b className="block font-extrabold">Not an emergency response channel</b>
          The Complaint Box is for reporting service, conduct, or technical concerns. For urgent medical or safety emergencies, use <b>Emergency SOS</b> or call your local emergency services immediately.
        </div>
      </div>
      {go && (
        <button
          type="button"
          onClick={() => go('emergency')}
          className="btn-danger btn-small shrink-0"
        >
          <Icon name="siren" className="w-4 h-4" /> Emergency SOS
        </button>
      )}
    </div>
  );
}

function ComplaintStepper({ status }) {
  if (status === 'Rejected') {
    return (
      <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-center gap-2 text-sm font-bold text-red-900">
        <Icon name="close" className="w-4 h-4 text-danger" />
        This complaint has been marked Rejected. See the activity history below for details.
      </div>
    );
  }
  const idx = PROGRESS_STEPS.indexOf(status);
  return (
    <div aria-label={`Complaint progress: ${status}`} className="py-1">
      <div className="flex items-center gap-1.5">
        {PROGRESS_STEPS.map((step, i) => {
          const done = idx >= i;
          return (
            <div key={step} className="flex-1 min-w-0">
              <div className={`h-2 rounded-full transition-colors ${done ? 'bg-primary' : 'bg-brand-border'}`} />
              <span className={`block mt-1.5 text-[11px] font-semibold truncate ${done ? 'text-brand-forest' : 'text-brand-muted/70'}`}>
                {step}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ActivityTimeline({ activities = [] }) {
  if (!activities.length) {
    return <p className="text-sm text-brand-muted">No activity updates recorded yet.</p>;
  }
  return (
    <ol className="relative space-y-4 before:absolute before:left-[17px] before:top-3 before:bottom-3 before:w-px before:bg-brand-border">
      {activities.map((a) => (
        <li key={a.id} className="relative flex items-start gap-3.5">
          <span
            className={`relative z-10 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
              a.is_internal
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : a.activity_type === 'info_requested' || a.activity_type === 'user_reply'
                ? 'bg-sky-50 border-sky-200 text-sky-900'
                : a.activity_type === 'resolved' || a.activity_type === 'closed'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-brand-canvas border-brand-border text-brand-forest'
            }`}
          >
            <Icon name={ACTIVITY_ICONS[a.activity_type] || 'activity'} className="w-4 h-4" />
          </span>
          <div
            className={`flex-1 min-w-0 rounded-xl border p-3 ${
              a.is_internal ? 'border-amber-200 bg-amber-50/50' : 'border-brand-border/80 bg-white'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-brand-forest">
                  {ACTIVITY_LABELS[a.activity_type] || a.activity_type}
                </span>
                {a.is_internal && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-200/80 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                    <Icon name="lock" className="w-3 h-3" /> Internal (Staff only)
                  </span>
                )}
              </div>
              <span className="text-xs text-brand-muted whitespace-nowrap" title={fmtDateTime(a.created_at)}>
                {timeAgo(a.created_at)}
              </span>
            </div>
            <p className="text-sm text-brand-forest mt-1 whitespace-pre-wrap leading-relaxed">{a.message}</p>
            <p className="text-xs text-brand-muted mt-1.5">
              By <b className="text-brand-forest">{a.actor_name || 'Care Team'}</b>
              {a.actor_role ? ` (${a.actor_role})` : ''} · {fmtDateTime(a.created_at)}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

// =====================================================================
// ELDERLY & FAMILY VIEW — Complaint Box + Complaint Tracking History
// =====================================================================
export function ComplaintBox({ user, go, profiles = [], onNotificationsChanged }) {
  const [tab, setTab] = useState('submit'); // submit | history
  const [selectedId, setSelectedId] = useState(null);
  const [submittedConfirmation, setSubmittedConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false); // blocks a second submit before React re-renders the disabled button
  const [formErr, setFormErr] = useState('');
  const [toastNode, toast] = useToast();

  const cats = useData('/api/complaint-categories');
  const complaints = useData('/api/complaints');
  const reqs = useData('/api/requests');
  const appts = useData('/api/appointments');

  const [form, setForm] = useState({
    elderly_profile_id: '',
    category: '',
    priority: 'normal',
    subject: '',
    description: '',
    related_request_id: '',
    related_appointment_id: '',
  });

  const activeProfileId = form.elderly_profile_id || profiles[0]?.id || '';
  const categoryList = cats.data?.categories || [];
  const activeCategory = form.category || categoryList[0]?.name || '';

  const relatedRequests = useMemo(
    () => (reqs.data?.requests || []).filter((r) => r.elderly_id === activeProfileId),
    [reqs.data, activeProfileId]
  );
  const relatedAppointments = useMemo(
    () => (appts.data?.appointments || []).filter((a) => a.elderly_id === activeProfileId),
    [appts.data, activeProfileId]
  );

  async function handleSubmit(e) {
    e.preventDefault();
    if (submittingRef.current) return;
    setFormErr('');
    if (!activeProfileId) {
      setFormErr('No linked elderly profile is available for this account.');
      return;
    }
    if (!activeCategory) {
      setFormErr('Please choose a complaint category.');
      return;
    }
    if (form.subject.trim().length < 3) {
      setFormErr('Please enter a subject (at least 3 characters).');
      return;
    }
    if (form.description.trim().length < 10) {
      setFormErr('Please describe your concern in more detail (at least 10 characters).');
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    try {
      const d = await post('/api/complaints', {
        elderly_profile_id: activeProfileId,
        category: activeCategory,
        priority: form.priority,
        subject: form.subject.trim(),
        description: form.description.trim(),
        related_request_id: form.related_request_id || undefined,
        related_appointment_id: form.related_appointment_id || undefined,
      });
      setSubmittedConfirmation(d.complaint);
      setForm((f) => ({
        ...f,
        subject: '',
        description: '',
        priority: 'normal',
        related_request_id: '',
        related_appointment_id: '',
      }));
      complaints.reload();
      onNotificationsChanged?.();
      toast(`Complaint submitted (${d.complaint.complaint_reference}).`);
    } catch (err) {
      setFormErr(err.message);
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  const list = complaints.data?.complaints || [];

  return (
    <div className="space-y-6">
      {toastNode}

      <GreetingBanner
        role={user.role}
        title="Complaint Box"
        subtitle="Share a concern about care services, behavior, medications, appointments, transportation, or technical issues. Every submission receives a unique tracking reference."
      />

      <SafetyNotice go={go} />

      {/* Switch between Submit & Tracking History */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Complaint Box sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'submit'}
          onClick={() => setTab('submit')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold border transition-colors min-h-[46px] ${
            tab === 'submit'
              ? 'bg-brand-forest text-white border-brand-forest'
              : 'bg-white text-brand-forest border-brand-border hover:bg-brand-canvas'
          }`}
        >
          <Icon name="plus" className="w-4 h-4" /> Submit Complaint
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'history'}
          onClick={() => setTab('history')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold border transition-colors min-h-[46px] ${
            tab === 'history'
              ? 'bg-brand-forest text-white border-brand-forest'
              : 'bg-white text-brand-forest border-brand-border hover:bg-brand-canvas'
          }`}
        >
          <Icon name="fileText" className="w-4 h-4" /> My Complaints ({list.length})
        </button>
      </div>

      {tab === 'submit' && (
        <>
          {submittedConfirmation && (
            <section
              role="status"
              className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-5 sm:p-6 shadow-card"
            >
              <div className="flex items-start gap-3">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                  <Icon name="checkCircle" className="w-6 h-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-lg sm:text-xl font-extrabold text-emerald-950">
                    Complaint submitted successfully
                  </h3>
                  <p className="text-sm text-emerald-900 mt-1">
                    Your concern has been recorded for review by the care team. Please keep this reference number for your records.
                  </p>
                  <div className="mt-4 grid sm:grid-cols-3 gap-3 rounded-xl bg-white border border-emerald-200 p-4 text-sm">
                    <div>
                      <span className="text-xs font-semibold text-brand-muted block">Complaint Reference</span>
                      <span className="font-extrabold text-brand-forest tracking-wide select-all">
                        {submittedConfirmation.complaint_reference}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs font-semibold text-brand-muted block">Submission Date</span>
                      <span className="font-bold text-brand-forest">
                        {fmtDateTime(submittedConfirmation.created_at)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs font-semibold text-brand-muted block">Current Status</span>
                      <span className="mt-0.5 inline-block"><Badge>{submittedConfirmation.status}</Badge></span>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      className="btn-primary btn-small"
                      onClick={() => {
                        setSelectedId(submittedConfirmation.id);
                        setTab('history');
                      }}
                    >
                      Track this complaint
                    </button>
                    <button
                      type="button"
                      className="btn-light btn-small"
                      onClick={() => setSubmittedConfirmation(null)}
                    >
                      Submit another
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {!profiles.length ? (
            <SectionCard title="Submit a Complaint" icon="messageSquare">
              <EmptyState
                icon="lock"
                title="No linked elderly profile"
                description="Complaints must be linked to an elderly profile you are authorized to manage. Please contact your coordinator or ask the elderly person to link your account."
              />
            </SectionCard>
          ) : (
            <SectionCard
              title="Submit a Complaint"
              subtitle="Provide as much detail as possible so our care team can investigate properly."
              icon="messageSquare"
            >
              <form className="space-y-4" onSubmit={handleSubmit} noValidate>
                {formErr && (
                  <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">
                    {formErr}
                  </div>
                )}

                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <Field
                    label={user.role === 'family' ? 'Linked elderly profile' : 'Elderly profile'}
                    options={profiles.map((p) => ({ value: p.id, label: p.name || p.id }))}
                    value={activeProfileId}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        elderly_profile_id: e.target.value,
                        related_request_id: '',
                        related_appointment_id: '',
                      }))
                    }
                    disabled={profiles.length <= 1}
                  />
                  <Field
                    label="Complaint category"
                    options={categoryList.map((c) => ({ value: c.name, label: c.name }))}
                    value={activeCategory}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                  />
                  <Field
                    label="Priority"
                    options={PRIORITY_OPTIONS}
                    value={form.priority}
                    onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
                  />
                </div>
                {activeCategory === 'Staff Behavior' && (
                  <p className="text-sm font-semibold text-brand-forest bg-brand-canvas border border-brand-border rounded-lg px-3 py-2">
                    Complaints about staff are seen and handled by administrators only.
                  </p>
                )}

                <Field
                  label="Subject"
                  required
                  placeholder="Brief summary of the issue (e.g., Late arrival for morning assistance)"
                  value={form.subject}
                  onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                />

                <Field
                  label="Detailed description"
                  textarea
                  required
                  rows="5"
                  placeholder="Describe what happened, when it happened, who was involved, and what outcome you are requesting."
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                />

                <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-brand-border/60">
                  <Field
                    label="Related care request (optional)"
                    options={[
                      { value: '', label: 'None' },
                      ...relatedRequests.map((r) => ({
                        value: r.id,
                        label: `${r.category} — ${String(r.description || '').slice(0, 42)} (${r.status})`,
                      })),
                    ]}
                    value={form.related_request_id}
                    onChange={(e) => setForm((f) => ({ ...f, related_request_id: e.target.value }))}
                  />
                  <Field
                    label="Related appointment (optional)"
                    options={[
                      { value: '', label: 'None' },
                      ...relatedAppointments.map((a) => ({
                        value: a.id,
                        label: `${a.provider} — ${a.appointment_date} (${a.status})`,
                      })),
                    ]}
                    value={form.related_appointment_id}
                    onChange={(e) => setForm((f) => ({ ...f, related_appointment_id: e.target.value }))}
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <p className="text-xs text-brand-muted">
                    Submission date and a unique reference number are assigned automatically.
                  </p>
                  <button type="submit" disabled={busy} className="btn-primary min-h-[48px]">
                    <Icon name="checkCircle" className="w-5 h-5" />
                    {busy ? 'Submitting…' : 'Submit Complaint'}
                  </button>
                </div>
              </form>
            </SectionCard>
          )}
        </>
      )}

      {tab === 'history' && (
        <SectionCard
          title="Complaint Tracking History"
          subtitle="Only complaints you submitted or those linked to your authorized elderly profiles appear here."
          icon="fileText"
          action={
            <button type="button" className="btn-light btn-small" onClick={complaints.reload}>
              <Icon name="refresh" className="w-4 h-4" /> Refresh
            </button>
          }
        >
          {complaints.error ? (
            <ErrorState error={complaints.error} onRetry={complaints.reload} />
          ) : !complaints.data ? (
            <SkeletonRows rows={4} />
          ) : !list.length ? (
            <EmptyState
              icon="inbox"
              title="No complaints submitted yet"
              description="When you submit a complaint, you can track its review status and updates here."
              action={
                <button type="button" className="btn-primary btn-small" onClick={() => setTab('submit')}>
                  Submit a complaint
                </button>
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-brand-border text-xs uppercase tracking-wide text-brand-muted">
                      <th className="py-3 pr-3 font-semibold">Reference</th>
                      <th className="py-3 pr-3 font-semibold">Subject &amp; Category</th>
                      <th className="py-3 pr-3 font-semibold">Submitted</th>
                      <th className="py-3 pr-3 font-semibold">Status</th>
                      <th className="py-3 pr-3 font-semibold">Last Updated</th>
                      <th className="py-3 pr-3 font-semibold">Assigned To</th>
                      <th className="py-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-brand-border/60 text-sm">
                    {list.map((c) => (
                      <tr key={c.id} className="hover:bg-brand-canvas/40">
                        <td className="py-3 pr-3 font-bold text-brand-forest whitespace-nowrap tabular-nums">
                          {c.complaint_reference}
                        </td>
                        <td className="py-3 pr-3 min-w-[220px]">
                          <p className="font-bold text-brand-forest">{c.subject}</p>
                          <p className="text-xs text-brand-muted mt-0.5">
                            {c.category}
                            {profiles.length > 1 && c.elderly_name ? ` · ${c.elderly_name}` : ''}
                          </p>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap text-brand-muted">{fmtDate(c.created_at)}</td>
                        <td className="py-3 pr-3 whitespace-nowrap"><Badge>{c.status}</Badge></td>
                        <td className="py-3 pr-3 whitespace-nowrap text-brand-muted">{timeAgo(c.updated_at)}</td>
                        <td className="py-3 pr-3 whitespace-nowrap text-brand-forest">
                          {c.assigned_to_name ? 'Care Team' : <span className="text-brand-muted">Unassigned</span>}
                        </td>
                        <td className="py-3 text-right">
                          <button type="button" className="btn-light btn-small" onClick={() => setSelectedId(c.id)}>
                            View Details
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile / Tablet Cards */}
              <ul className="lg:hidden space-y-3">
                {list.map((c) => (
                  <li key={c.id} className="rounded-xl border border-brand-border bg-white p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-primary tracking-wide">{c.complaint_reference}</p>
                        <h4 className="text-base font-extrabold text-brand-forest mt-0.5">{c.subject}</h4>
                        <p className="text-xs text-brand-muted mt-0.5">{c.category}</p>
                      </div>
                      <Badge>{c.status}</Badge>
                    </div>
                    <ComplaintStepper status={c.status} />
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-brand-border/60 text-xs text-brand-muted">
                      <span>Submitted {fmtDate(c.created_at)} · Updated {timeAgo(c.updated_at)}</span>
                      <button type="button" className="btn-light btn-small" onClick={() => setSelectedId(c.id)}>
                        View Details
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </SectionCard>
      )}

      {selectedId && (
        <ComplaintUserDetailModal
          id={selectedId}
          onClose={() => setSelectedId(null)}
          onChanged={() => complaints.reload()}
        />
      )}
    </div>
  );
}

function ComplaintUserDetailModal({ id, onClose, onChanged }) {
  const { data, error, reload } = useData(`/api/complaints/${id}`);
  const c = data?.complaint;
  const activities = data?.activities || [];
  const [reply, setReply] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyMsg, setReplyMsg] = useState(null);
  const replyingRef = useRef(false);
  // The newest public entry is a staff question that has not been answered yet.
  const lastPublic = [...activities].reverse().find((a) => !a.is_internal);
  const awaitingReply = lastPublic?.activity_type === 'info_requested';

  async function sendReply(e) {
    e.preventDefault();
    if (replyingRef.current) return;
    if (reply.trim().length < 2) {
      setReplyMsg({ tone: 'error', text: 'Please write your reply.' });
      return;
    }
    replyingRef.current = true;
    setReplyBusy(true);
    setReplyMsg(null);
    try {
      await post(`/api/complaints/${c.id}/replies`, { message: reply.trim() });
      setReply('');
      setReplyMsg({ tone: 'success', text: 'Reply sent to the care team.' });
      reload();
      onChanged?.();
    } catch (err) {
      setReplyMsg({ tone: 'error', text: err.message });
    } finally {
      replyingRef.current = false;
      setReplyBusy(false);
    }
  }

  return (
    <Modal wide title={c ? `Complaint ${c.complaint_reference}` : 'Complaint details'} onClose={onClose}>
      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !c ? (
        <SkeletonRows rows={4} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{c.status}</Badge>
            <PriorityBadge priority={c.priority} />
            <span className="badge bg-brand-canvas border border-brand-border text-brand-forest">{c.category}</span>
          </div>

          <ComplaintStepper status={c.status} />

          <div className="rounded-xl border border-brand-border bg-brand-canvas/40 p-4 space-y-2">
            <h3 className="text-lg font-extrabold text-brand-forest">{c.subject}</h3>
            <p className="text-sm sm:text-base text-brand-forest whitespace-pre-wrap leading-relaxed">{c.description}</p>
          </div>

          <dl className="grid sm:grid-cols-2 gap-3 text-sm">
            <div><dt className="text-brand-muted">Elderly profile</dt><dd className="font-bold text-brand-forest">{c.elderly_name || '—'}</dd></div>
            <div><dt className="text-brand-muted">Submitted by</dt><dd className="font-bold text-brand-forest">{c.submitted_by_name || '—'}</dd></div>
            <div><dt className="text-brand-muted">Submitted on</dt><dd className="font-bold text-brand-forest">{fmtDateTime(c.created_at)}</dd></div>
            <div><dt className="text-brand-muted">Last updated</dt><dd className="font-bold text-brand-forest">{fmtDateTime(c.updated_at)}</dd></div>
            <div><dt className="text-brand-muted">Assigned team</dt><dd className="font-bold text-brand-forest">{c.assigned_to_name ? 'Care Team' : 'Pending assignment'}</dd></div>
            {c.resolved_at && (
              <div><dt className="text-brand-muted">Resolved on</dt><dd className="font-bold text-brand-forest">{fmtDateTime(c.resolved_at)}</dd></div>
            )}
          </dl>

          {(c.related_request || c.related_appointment) && (
            <div className="grid sm:grid-cols-2 gap-3">
              {c.related_request && (
                <div className="rounded-xl border border-brand-border p-3 text-sm">
                  <p className="text-xs font-bold uppercase text-brand-muted">Related Care Request</p>
                  <p className="font-bold text-brand-forest mt-0.5">{c.related_request.category} ({c.related_request.status})</p>
                </div>
              )}
              {c.related_appointment && (
                <div className="rounded-xl border border-brand-border p-3 text-sm">
                  <p className="text-xs font-bold uppercase text-brand-muted">Related Appointment</p>
                  <p className="font-bold text-brand-forest mt-0.5">{c.related_appointment.provider} — {c.related_appointment.appointment_date}</p>
                </div>
              )}
            </div>
          )}

          {c.resolution_summary && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-900">Resolution Summary</p>
              <p className="text-sm text-emerald-950 mt-1 whitespace-pre-wrap">{c.resolution_summary}</p>
            </div>
          )}

          <section>
            <h4 className="text-base font-extrabold text-brand-forest mb-3">Progress Timeline</h4>
            <ActivityTimeline activities={activities} />
          </section>

          {c.status !== 'Closed' && (
            <form onSubmit={sendReply} className={`rounded-xl border p-4 space-y-3 ${awaitingReply ? 'border-sky-300 bg-sky-50' : 'border-brand-border'}`}>
              <label htmlFor={`complaint-reply-${c.id}`} className="block text-base font-extrabold text-brand-forest">
                {awaitingReply ? 'The care team asked for more information — reply here' : 'Add more information'}
              </label>
              <textarea
                id={`complaint-reply-${c.id}`}
                className="input text-base"
                rows="3"
                maxLength={2000}
                placeholder="Write your reply to the care team…"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                disabled={replyBusy}
              />
              {replyMsg && (
                <p role={replyMsg.tone === 'error' ? 'alert' : 'status'} className={`text-sm font-semibold ${replyMsg.tone === 'error' ? 'text-red-800' : 'text-emerald-800'}`}>
                  {replyMsg.text}
                </p>
              )}
              <div className="flex justify-end">
                <button type="submit" disabled={replyBusy || !reply.trim()} className="btn-primary min-h-[44px]">
                  {replyBusy ? 'Sending…' : 'Send reply'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}

// =====================================================================
// COORDINATOR & ADMINISTRATOR VIEW — Complaint Management Console
// =====================================================================
export function ComplaintManagement({ user }) {
  const isAdmin = user.role === 'admin';
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [toastNode, toast] = useToast();

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (category) p.set('category', category);
    if (status) p.set('status', status);
    if (priority) p.set('priority', priority);
    if (dateFrom) p.set('date_from', dateFrom);
    if (dateTo) p.set('date_to', dateTo);
    const s = p.toString();
    return s ? `?${s}` : '';
  }, [q, category, status, priority, dateFrom, dateTo]);

  const listData = useData(`/api/complaints${qs}`);
  const analytics = useData('/api/complaints/analytics');
  const cats = useData(`/api/complaint-categories${isAdmin ? '?include_inactive=true' : ''}`);
  const staffData = useData('/api/complaints/staff');

  const items = listData.data?.complaints || [];
  const a = analytics.data?.analytics;
  const staffList = staffData.data?.staff || [];
  const catList = cats.data?.categories || [];
  const hasFilters = Boolean(q || category || status || priority || dateFrom || dateTo);

  function refreshAll() {
    listData.reload();
    analytics.reload();
  }

  async function addCategory(e) {
    e.preventDefault();
    if (!newCatName.trim()) return;
    try {
      await post('/api/complaint-categories', { name: newCatName.trim(), description: newCatDesc.trim() });
      setNewCatName('');
      setNewCatDesc('');
      cats.reload();
      toast('Complaint category added.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      {toastNode}

      <GreetingBanner
        role={user.role}
        title="Complaint Management"
        subtitle="Review, triage, assign, investigate, and resolve complaints with a complete internal audit trail."
        actions={
          <button
            type="button"
            onClick={refreshAll}
            className="btn border border-white/25 bg-white/10 hover:bg-white/20 text-white min-h-[44px] px-4 text-sm font-bold"
          >
            <Icon name="refresh" className="w-4 h-4" /> Refresh
          </button>
        }
      />

      {/* KPI Summary */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <KpiCard icon="messageSquare" label="Total" value={a ? a.total : '—'} tone="neutral" onClick={() => setStatus('')} />
        <KpiCard icon="inbox" label="Submitted" value={a ? a.by_status.Submitted : '—'} tone="blue" onClick={() => setStatus('Submitted')} />
        <KpiCard icon="search" label="Under Review" value={a ? a.by_status['Under Review'] : '—'} tone="teal" onClick={() => setStatus('Under Review')} />
        <KpiCard icon="activity" label="In Progress" value={a ? a.by_status['In Progress'] : '—'} tone="amber" onClick={() => setStatus('In Progress')} />
        <KpiCard icon="checkCircle" label="Resolved" value={a ? a.by_status.Resolved : '—'} tone="emerald" onClick={() => setStatus('Resolved')} />
        <KpiCard icon="close" label="Rejected" value={a ? a.by_status.Rejected : '—'} tone="neutral" onClick={() => setStatus('Rejected')} />
      </div>

      {/* Filters */}
      <SectionCard title="Filter Complaints" icon="search">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6 items-end">
          <label className="block lg:col-span-2">
            <span className="label text-sm">Search</span>
            <input
              type="search"
              className="input min-h-[46px] py-2 text-sm"
              placeholder="Reference, subject, elderly, or submitter"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <Field
            label="Category"
            options={[{ value: '', label: 'All categories' }, ...catList.map((c) => ({ value: c.name, label: c.name }))]}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="input min-h-[46px] py-2 text-sm"
          />
          <Field
            label="Status"
            options={[{ value: '', label: 'All statuses' }, ...COMPLAINT_STATUSES.map((s) => ({ value: s, label: s }))]}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="input min-h-[46px] py-2 text-sm"
          />
          <Field
            label="Priority"
            options={[{ value: '', label: 'All priorities' }, ...PRIORITY_OPTIONS]}
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="input min-h-[46px] py-2 text-sm"
          />
          <button
            type="button"
            disabled={!hasFilters}
            onClick={() => { setQ(''); setCategory(''); setStatus(''); setPriority(''); setDateFrom(''); setDateTo(''); }}
            className="btn-light min-h-[46px] text-sm"
          >
            Clear Filters
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 mt-3">
          <Field
            label="Submitted from"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="input min-h-[44px] py-2 text-sm"
          />
          <Field
            label="Submitted to"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="input min-h-[44px] py-2 text-sm"
          />
        </div>
      </SectionCard>

      {/* Queue Table */}
      <SectionCard
        title={`Complaints (${items.length})`}
        subtitle="Internal investigation notes are strictly restricted to coordinators and administrators."
        icon="fileText"
      >
        {listData.error ? (
          <ErrorState error={listData.error} onRetry={listData.reload} />
        ) : !listData.data ? (
          <SkeletonRows rows={6} />
        ) : !items.length ? (
          <EmptyState
            icon="inbox"
            title={hasFilters ? 'No complaints match your filters' : 'No complaints recorded yet'}
            description={hasFilters ? 'Try clearing one or more filters.' : 'Complaints submitted by elderly users and family members will appear here.'}
          />
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-brand-border text-xs uppercase tracking-wide text-brand-muted">
                    <th className="py-3 pr-3 font-semibold">Reference</th>
                    <th className="py-3 pr-3 font-semibold">Subject &amp; Category</th>
                    <th className="py-3 pr-3 font-semibold">Elderly / Submitter</th>
                    <th className="py-3 pr-3 font-semibold">Priority</th>
                    <th className="py-3 pr-3 font-semibold">Status</th>
                    <th className="py-3 pr-3 font-semibold">Assigned</th>
                    <th className="py-3 pr-3 font-semibold">Updated</th>
                    <th className="py-3 text-right font-semibold">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border/60 text-sm">
                  {items.map((c) => (
                    <tr key={c.id} className="hover:bg-brand-canvas/40">
                      <td className="py-3 pr-3 font-bold text-brand-forest whitespace-nowrap">
                        {c.complaint_reference}
                        {c.internal_notes_count > 0 && (
                          <span className="block text-[11px] font-semibold text-amber-800">
                            {c.internal_notes_count} internal note{c.internal_notes_count === 1 ? '' : 's'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-3 min-w-[200px]">
                        <p className="font-bold text-brand-forest">{c.subject}</p>
                        <p className="text-xs text-brand-muted">{c.category}</p>
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <p className="font-semibold text-brand-forest">{c.elderly_name || '—'}</p>
                        <p className="text-xs text-brand-muted">By {c.submitted_by_name}</p>
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap"><PriorityBadge priority={c.priority} /></td>
                      <td className="py-3 pr-3 whitespace-nowrap"><Badge>{c.status}</Badge></td>
                      <td className="py-3 pr-3 whitespace-nowrap text-brand-forest">
                        {c.assigned_to_name || <span className="text-amber-800 font-semibold">Unassigned</span>}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap text-brand-muted">{timeAgo(c.updated_at)}</td>
                      <td className="py-3 text-right">
                        <button type="button" className="btn-primary btn-small" onClick={() => setSelectedId(c.id)}>
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="lg:hidden space-y-3">
              {items.map((c) => (
                <li key={c.id} className="rounded-xl border border-brand-border bg-white p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-primary">{c.complaint_reference}</p>
                      <h4 className="font-extrabold text-brand-forest">{c.subject}</h4>
                      <p className="text-xs text-brand-muted">{c.category} · {c.elderly_name}</p>
                    </div>
                    <Badge>{c.status}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-brand-border/60 text-xs">
                    <div className="flex items-center gap-2">
                      <PriorityBadge priority={c.priority} />
                      <span className="text-brand-muted">{c.assigned_to_name || 'Unassigned'}</span>
                    </div>
                    <button type="button" className="btn-primary btn-small" onClick={() => setSelectedId(c.id)}>
                      Manage
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </SectionCard>

      {/* Admin-only Category Management */}
      {isAdmin && (
        <SectionCard
          title="Complaint Categories (Admin)"
          subtitle="Extend or toggle complaint categories available in the Complaint Box."
          icon="settings"
        >
          <div className="flex flex-wrap gap-2 mb-4">
            {catList.map((c) => (
              <span
                key={c.id}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold ${
                  c.is_active === 'true'
                    ? 'border-brand-border bg-brand-canvas text-brand-forest'
                    : 'border-slate-300 bg-slate-100 text-slate-500 line-through'
                }`}
              >
                {c.name}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await patch(`/api/complaint-categories/${c.id}`, {
                        is_active: c.is_active === 'true' ? 'false' : 'true',
                      });
                      cats.reload();
                    } catch (err) {
                      toast(err.message, 'error');
                    }
                  }}
                  className="text-primary hover:underline font-bold"
                >
                  {c.is_active === 'true' ? 'Disable' : 'Enable'}
                </button>
              </span>
            ))}
          </div>
          <form className="grid sm:grid-cols-[1fr_1.5fr_auto] gap-3 items-end" onSubmit={addCategory}>
            <Field label="New category name" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="e.g., Billing & Fees" />
            <Field label="Description (optional)" value={newCatDesc} onChange={(e) => setNewCatDesc(e.target.value)} placeholder="Short description for users" />
            <button type="submit" className="btn-light min-h-[50px]">Add Category</button>
          </form>
        </SectionCard>
      )}

      {selectedId && (
        <ComplaintStaffModal
          id={selectedId}
          staffList={staffList}
          isAdmin={isAdmin}
          onClose={() => setSelectedId(null)}
          onChanged={() => {
            refreshAll();
          }}
          toast={toast}
        />
      )}
    </div>
  );
}

function ComplaintStaffModal({ id, staffList, isAdmin, onClose, onChanged, toast }) {
  const { data, error, reload } = useData(`/api/complaints/${id}`);
  const c = data?.complaint;
  const activities = data?.activities || [];

  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [resolution, setResolution] = useState('');
  const [saving, setSaving] = useState(false);

  const [actType, setActType] = useState('internal_note');
  const [actMessage, setActMessage] = useState('');
  const [actBusy, setActBusy] = useState(false);

  useEffect(() => {
    if (c) {
      setStatus(c.status);
      setPriority(c.priority);
      setAssignedTo(c.assigned_to || '');
      setResolution(c.resolution_summary || '');
    }
  }, [c?.id, c?.updated_at]);

  async function saveChanges(e) {
    e.preventDefault();
    const decidingNow =
      status !== c.status &&
      (['Resolved', 'Rejected'].includes(status) || (status === 'Closed' && !['Resolved', 'Rejected'].includes(c.status)));
    if (decidingNow && resolution.trim().length < 5) {
      toast(`Please write a resolution summary or reason before marking this complaint ${status}. The elderly person and family will see it.`, 'error');
      return;
    }
    setSaving(true);
    try {
      await patch(`/api/complaints/${c.id}`, {
        status,
        priority,
        assigned_to: assignedTo,
        resolution_summary: resolution,
      });
      toast('Complaint updated.');
      reload();
      onChanged();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function addActivity(e) {
    e.preventDefault();
    if (!actMessage.trim()) return;
    setActBusy(true);
    try {
      await post(`/api/complaints/${c.id}/activities`, {
        activity_type: actType,
        is_internal: actType === 'internal_note',
        message: actMessage.trim(),
      });
      setActMessage('');
      toast(actType === 'internal_note' ? 'Internal note added (staff only).' : 'Update recorded.');
      reload();
      onChanged();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setActBusy(false);
    }
  }

  const canCloseDirectly = c && c.status === 'Resolved';

  return (
    <Modal wide title={c ? `Manage ${c.complaint_reference}` : 'Complaint details'} onClose={onClose}>
      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !c ? (
        <SkeletonRows rows={5} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{c.status}</Badge>
            <PriorityBadge priority={c.priority} />
            <span className="badge bg-brand-canvas border border-brand-border text-brand-forest">{c.category}</span>
            {c.admin_only && <span className="badge bg-amber-100 border border-amber-300 text-amber-950">Admin only</span>}
          </div>

          <ComplaintStepper status={c.status} />

          <div className="rounded-xl border border-brand-border bg-brand-canvas/40 p-4 space-y-2">
            <h3 className="text-lg font-extrabold text-brand-forest">{c.subject}</h3>
            <p className="text-sm text-brand-forest whitespace-pre-wrap leading-relaxed">{c.description}</p>
            <div className="pt-2 border-t border-brand-border/60 flex flex-wrap gap-x-4 gap-y-1 text-xs text-brand-muted">
              <span>Elderly: <b className="text-brand-forest">{c.elderly_name || '—'}</b></span>
              <span>Submitted by: <b className="text-brand-forest">{c.submitted_by_name} ({c.submitted_by_role})</b></span>
              <span>Created: <b className="text-brand-forest">{fmtDateTime(c.created_at)}</b></span>
            </div>
          </div>

          {/* Workflow Controls */}
          <form onSubmit={saveChanges} className="rounded-xl border border-brand-border p-4 space-y-4">
            <h4 className="text-base font-extrabold text-brand-forest">Workflow &amp; Assignment</h4>
            <div className="grid sm:grid-cols-3 gap-3">
              <Field
                label="Status"
                options={COMPLAINT_STATUSES.map((s) => ({ value: s, label: s }))}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              />
              <Field
                label="Priority"
                options={PRIORITY_OPTIONS}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
              <Field
                label="Assign to staff"
                options={[
                  { value: '', label: 'Unassigned' },
                  ...staffList
                    .filter((s) => !c.admin_only || s.role === 'admin')
                    .map((s) => ({ value: s.id, label: `${s.name} (${s.role})` })),
                ]}
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
              />
            </div>

            <Field
              label="Resolution summary / reason (required to resolve, reject or close; shown to elderly/family only after that)"
              textarea
              rows="3"
              placeholder="Summarize findings and resolution steps taken…"
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            />

            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex flex-wrap gap-2">
                {canCloseDirectly && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await patch(`/api/complaints/${c.id}`, { status: 'Closed' });
                        toast('Complaint closed.');
                        reload();
                        onChanged();
                      } catch (err) {
                        toast(err.message, 'error');
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="btn-light btn-small"
                  >
                    Close Resolved Complaint
                  </button>
                )}
                {isAdmin && c.status === 'Closed' && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await patch(`/api/complaints/${c.id}`, { status: 'Under Review' });
                        toast('Complaint reopened.');
                        reload();
                        onChanged();
                      } catch (err) {
                        toast(err.message, 'error');
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="btn-light btn-small"
                  >
                    Reopen for Review
                  </button>
                )}
              </div>
              <button type="submit" disabled={saving} className="btn-primary btn-small">
                {saving ? 'Saving…' : 'Save Updates'}
              </button>
            </div>
          </form>

          {/* Add Note / Action / Request Info */}
          <form onSubmit={addActivity} className="rounded-xl border border-brand-border p-4 space-y-3">
            <h4 className="text-base font-extrabold text-brand-forest">Log Investigation Note or Action</h4>
            <div className="flex flex-wrap gap-2">
              {[
                { id: 'internal_note', label: 'Internal Note (Staff Only)', icon: 'lock' },
                { id: 'action_taken', label: 'Action Taken (Public)', icon: 'checkCircle' },
                { id: 'info_requested', label: 'Request Info (Notifies Submitter)', icon: 'messageSquare' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActType(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                    actType === t.id
                      ? t.id === 'internal_note'
                        ? 'bg-amber-100 border-amber-400 text-amber-950'
                        : 'bg-brand-forest border-brand-forest text-white'
                      : 'bg-white border-brand-border text-brand-forest hover:bg-brand-canvas'
                  }`}
                >
                  <Icon name={t.icon} className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              ))}
            </div>
            {actType === 'internal_note' && (
              <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Internal investigation notes are strictly restricted to coordinators and administrators. They are never returned to elderly users or family members.
              </p>
            )}
            <textarea
              className="input text-sm"
              rows="3"
              required
              placeholder={
                actType === 'internal_note'
                  ? 'Add private investigation notes…'
                  : actType === 'action_taken'
                  ? 'Record corrective action visible in the complaint timeline…'
                  : 'Ask the submitter for specific additional information…'
              }
              value={actMessage}
              onChange={(e) => setActMessage(e.target.value)}
            />
            <div className="flex justify-end">
              <button type="submit" disabled={actBusy || !actMessage.trim()} className="btn-light btn-small">
                {actBusy ? 'Posting…' : 'Record Entry'}
              </button>
            </div>
          </form>

          {/* Complete Activity History */}
          <section>
            <h4 className="text-base font-extrabold text-brand-forest mb-3">
              Complete Activity History ({activities.length})
            </h4>
            <ActivityTimeline activities={activities} />
          </section>
        </div>
      )}
    </Modal>
  );
}
