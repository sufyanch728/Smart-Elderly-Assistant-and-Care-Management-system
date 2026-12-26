import React, { useMemo, useState } from 'react';
import { post, patch } from '../../api.js';
import {
  Badge,
  ConfirmDialog,
  ErrorState,
  Field,
  Modal,
  Skeleton,
  fmtDateTime,
  timeAgo,
  useData,
  useToast,
} from '../../ui.jsx';
import { Icon } from '../Icons.jsx';
import { countdownLabel } from '../../time.js';
import {
  ActiveEmergencyBanner,
  EmptyState,
  GreetingBanner,
  PriorityBadge,
  RequestStepper,
  SectionCard,
  TextActionLink,
  fmtShortDate,
  fmtTime12,
  greetingForHour,
  useLocalNow,
  isEmergencyActive,
  sortUpcomingAppointments,
} from '../DashboardShared.jsx';

export function ElderlyDashboard({ user, go, profiles = [], onNotificationsChanged }) {
  const now = useLocalNow(); // local computer clock, so the greeting changes while the page is open
  const reqs = useData('/api/requests');
  const meds = useData('/api/medications');
  const appts = useData('/api/appointments');
  const alerts = useData('/api/emergency');
  const contacts = useData('/api/contacts');
  const notifs = useData('/api/notifications');
  const cats = useData('/api/categories');
  const [toastNode, toast] = useToast();

  const [sosOpen, setSosOpen] = useState(false);
  const [sosBusy, setSosBusy] = useState(false);
  const [sosNote, setSosNote] = useState('Emergency help requested from SOS button.');
  const [reqOpen, setReqOpen] = useState(false);
  const [reqBusy, setReqBusy] = useState(false);
  const [reqForm, setReqForm] = useState({ category: 'Shopping', priority: 'normal', description: '' });
  const [medBusyId, setMedBusyId] = useState(null);

  const primaryProfile = profiles[0];
  const primaryProfileId = primaryProfile?.id || '';

  const activeMeds = useMemo(
    () => (meds.data?.medications || []).filter((m) => m.reminder_status === 'active'),
    [meds.data]
  );

  const upcomingAppts = useMemo(
    () => sortUpcomingAppointments(appts.data?.appointments || []).slice(0, 4),
    [appts.data]
  );

  const sortedRequests = useMemo(() => {
    const list = [...(reqs.data?.requests || [])];
    const rank = (s) => ({ 'In Progress': 0, Assigned: 1, Submitted: 2, Completed: 3, Cancelled: 4 }[s] ?? 5);
    return list.sort((a, b) => rank(a.status) - rank(b.status) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }, [reqs.data]);

  const currentRequests = sortedRequests.filter((r) => !['Completed', 'Cancelled'].includes(r.status)).slice(0, 4);
  const recentNotifications = useMemo(
    () =>
      [...(notifs.data?.notifications || [])]
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
        .slice(0, 5),
    [notifs.data]
  );
  const unreadNotifs = recentNotifications.filter((n) => n.status === 'unread').length;

  const emergencyContacts = useMemo(
    () =>
      (contacts.data?.contacts || [])
        .filter((c) => c.is_emergency_contact === 'true' || !contacts.data?.contacts?.some((x) => x.is_emergency_contact === 'true'))
        .sort((a, b) => Number(a.priority || 99) - Number(b.priority || 99)),
    [contacts.data]
  );
  const topContact = emergencyContacts[0];

  const todayLabel = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  async function sendSos() {
    if (!primaryProfileId) {
      setSosOpen(false);
      toast('No elderly profile is linked to this account yet.', 'error');
      return;
    }
    setSosBusy(true);
    try {
      await post('/api/emergency', {
        elderly_id: primaryProfileId,
        alert_type: 'SOS',
        description: sosNote.trim() || 'Emergency help requested from SOS button.',
      });
      setSosOpen(false);
      setSosNote('Emergency help requested from SOS button.');
      toast('Emergency SOS sent. Your contacts and care team have been notified.');
      alerts.reload();
      notifs.reload();
      onNotificationsChanged?.();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSosBusy(false);
    }
  }

  async function submitQuickRequest(e) {
    e.preventDefault();
    if (!primaryProfileId) {
      toast('No elderly profile is linked to this account yet.', 'error');
      return;
    }
    if (!reqForm.description.trim()) {
      toast('Please tell us what help you need.', 'error');
      return;
    }
    setReqBusy(true);
    try {
      await post('/api/requests', {
        elderly_id: primaryProfileId,
        category: reqForm.category || 'General Help',
        priority: reqForm.priority,
        description: reqForm.description.trim(),
      });
      setReqOpen(false);
      setReqForm({ category: reqForm.category, priority: 'normal', description: '' });
      toast('Assistance request sent. A coordinator will assign a caregiver soon.');
      reqs.reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setReqBusy(false);
    }
  }

  async function markMedicationTaken(med) {
    setMedBusyId(med.id);
    try {
      await post(`/api/medications/${med.id}/record`, { status: 'taken' });
      toast(`${med.name} marked as taken.`);
      meds.reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setMedBusyId(null);
    }
  }

  async function markNotificationRead(id) {
    try {
      await patch(`/api/notifications/${id}/read`);
      notifs.reload();
      onNotificationsChanged?.();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  const categoryOptions = (cats.data?.categories || []).map((c) => c.name);
  if (categoryOptions.length && !categoryOptions.includes(reqForm.category)) {
    // Fallback if seed categories differ
  }

  return (
    <div className="space-y-6">
      {toastNode}

      {/* Welcoming Greeting Banner */}
      <GreetingBanner
        large
        role="elderly"
        meta={todayLabel}
        title={`${greetingForHour(now)}, ${user.name}`}
        subtitle="Everything you need for today is right here. Press Request Assistance for daily help, or Emergency SOS if you need urgent support."
      />

      {/* Active Emergency Alert Banner (if any) */}
      <ActiveEmergencyBanner alerts={alerts.data?.alerts || []} onOpen={() => go('emergency')} large />

      {/* Prominent Primary Actions: Request Assistance & Emergency SOS */}
      <div className="grid sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => {
            if (categoryOptions.length && !categoryOptions.includes(reqForm.category)) {
              setReqForm((f) => ({ ...f, category: categoryOptions[0] }));
            }
            setReqOpen(true);
          }}
          className="group rounded-2xl bg-primary hover:bg-brand-teal-dark text-white p-6 text-left shadow-card border border-primary transition-colors flex items-center justify-between gap-4 min-h-[108px]"
        >
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-mint mb-1.5">
              Daily Support
            </span>
            <span className="block text-2xl sm:text-[1.65rem] font-extrabold leading-tight">
              Request Assistance
            </span>
            <span className="block text-sm sm:text-base text-emerald-50 mt-1">
              Groceries, home help, errands, or companionship
            </span>
          </div>
          <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-white group-hover:bg-white/25 transition-colors">
            <Icon name="plus" className="w-7 h-7" strokeWidth="2.4" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSosOpen(true)}
          className="group rounded-2xl bg-danger hover:bg-[#9c2d2d] text-white p-6 text-left shadow-card border border-danger transition-colors flex items-center justify-between gap-4 min-h-[108px]"
        >
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-red-100 mb-1.5">
              Immediate Alert
            </span>
            <span className="block text-2xl sm:text-[1.65rem] font-extrabold leading-tight">
              Emergency SOS
            </span>
            <span className="block text-sm sm:text-base text-red-50 mt-1">
              Notify your family, caregiver &amp; coordinator now
            </span>
          </div>
          <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/20 text-white group-hover:bg-white/30 transition-colors">
            <Icon name="siren" className="w-7 h-7" strokeWidth="2.2" />
          </span>
        </button>
      </div>

      {/* Main Content Grid — Clean, spacious, easy to scan */}
      <div className="grid lg:grid-cols-3 gap-6">
        {/* Left 2 columns: Medications, Requests, Appointments */}
        <div className="lg:col-span-2 space-y-6">
          {/* Upcoming Medication Reminders */}
          <SectionCard
            title="Today's Medications"
            subtitle={activeMeds.length ? `${activeMeds.length} active reminder${activeMeds.length === 1 ? '' : 's'}` : 'Your medication schedule'}
            icon="pill"
            action={<TextActionLink onClick={() => go('medications')}>Manage all</TextActionLink>}
          >
            {meds.error ? (
              <ErrorState error={meds.error} onRetry={meds.reload} />
            ) : !meds.data ? (
              <div className="space-y-3">
                <Skeleton className="h-20" />
                <Skeleton className="h-20" />
              </div>
            ) : activeMeds.length ? (
              <ul className="space-y-3">
                {activeMeds.slice(0, 5).map((m) => {
                  const lastTaken = m.last_record?.status === 'taken' && String(m.last_record?.recorded_at || '').slice(0, 10) === new Date().toISOString().slice(0, 10);
                  return (
                    <li
                      key={m.id}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border p-4 ${
                        lastTaken ? 'border-emerald-200 bg-emerald-50/50' : 'border-brand-border bg-brand-canvas/40'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-lg font-extrabold text-brand-forest">{m.name}</span>
                          {lastTaken && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-900 px-2.5 py-0.5 text-xs font-bold">
                              <Icon name="check" className="w-3.5 h-3.5" /> Taken today
                            </span>
                          )}
                        </div>
                        <p className="text-base text-brand-muted mt-0.5">
                          <b className="text-brand-forest">{m.dosage}</b> · {m.frequency}
                        </p>
                        <p className="text-sm font-semibold text-primary mt-1 inline-flex items-center gap-1.5">
                          <Icon name="clock" className="w-4 h-4" /> Scheduled at {fmtTime12(m.schedule_time)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={medBusyId === m.id}
                        onClick={() => markMedicationTaken(m)}
                        className={`${lastTaken ? 'btn-light' : 'btn-primary'} btn-small shrink-0 min-h-[48px] px-5`}
                      >
                        <Icon name="checkCircle" className="w-4 h-4" />
                        <span>{medBusyId === m.id ? 'Saving…' : lastTaken ? 'Record again' : 'Mark taken'}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState
                compact
                icon="pill"
                title="No active medication reminders"
                description="Add your daily medicines so we can remind you on time."
                action={
                  <button type="button" className="btn-light btn-small" onClick={() => go('medications')}>
                    Add medication
                  </button>
                }
              />
            )}
          </SectionCard>

          {/* Current Assistance Request Status */}
          <SectionCard
            title="My Assistance Requests"
            subtitle={currentRequests.length ? `${currentRequests.length} active request${currentRequests.length === 1 ? '' : 's'}` : 'Track your support requests'}
            icon="requests"
            action={<TextActionLink onClick={() => go('requests')}>View all</TextActionLink>}
          >
            {reqs.error ? (
              <ErrorState error={reqs.error} onRetry={reqs.reload} />
            ) : !reqs.data ? (
              <div className="space-y-3">
                <Skeleton className="h-24" />
              </div>
            ) : currentRequests.length ? (
              <ul className="space-y-4">
                {currentRequests.map((r) => (
                  <li key={r.id} className="rounded-xl border border-brand-border bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-lg font-extrabold text-brand-forest">{r.category}</h4>
                          <PriorityBadge priority={r.priority} />
                        </div>
                        <p className="text-[15px] text-brand-muted mt-1">{r.description}</p>
                      </div>
                      <Badge>{r.status}</Badge>
                    </div>
                    <RequestStepper status={r.status} />
                    <div className="mt-3 pt-2.5 border-t border-brand-border/60 flex flex-wrap items-center justify-between gap-2 text-sm text-brand-muted">
                      <span>
                        {r.caregiver_name ? (
                          <>Caregiver: <b className="text-brand-forest">{r.caregiver_name}</b></>
                        ) : (
                          'Waiting for caregiver assignment'
                        )}
                      </span>
                      <span>Requested {timeAgo(r.created_at)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                compact
                icon="requests"
                title="No active requests right now"
                description={sortedRequests.length ? 'All your previous requests are closed.' : 'Whenever you need a hand with daily tasks, send a request.'}
                action={
                  <button type="button" className="btn-primary btn-small" onClick={() => setReqOpen(true)}>
                    Request Assistance
                  </button>
                }
              />
            )}
          </SectionCard>

          {/* Upcoming Appointments */}
          <SectionCard
            title="Upcoming Appointments"
            subtitle="Doctor visits and checkups"
            icon="calendar"
            action={<TextActionLink onClick={() => go('appointments')}>All reminders</TextActionLink>}
          >
            {appts.error ? (
              <ErrorState error={appts.error} onRetry={appts.reload} />
            ) : !appts.data ? (
              <div className="space-y-3">
                <Skeleton className="h-20" />
              </div>
            ) : upcomingAppts.length ? (
              <ul className="divide-y divide-brand-border/70">
                {upcomingAppts.map((a) => (
                  <li key={a.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="rounded-xl bg-brand-mint/60 text-brand-forest px-3 py-2 text-center shrink-0 min-w-[76px]">
                        <span className="block text-xs font-bold uppercase tracking-wide text-brand-teal">
                          {fmtShortDate(a.appointment_date)}
                        </span>
                        <span className="block text-sm font-extrabold tabular-nums">
                          {fmtTime12(a.appointment_time)}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-base sm:text-lg font-extrabold text-brand-forest truncate">{a.provider}</p>
                        <p className="text-sm text-brand-muted">
                          {a.reason || 'Medical appointment'}
                        </p>
                        {countdownLabel(a.appointment_date, a.appointment_time) && (
                          <span className="inline-block mt-1 rounded-full bg-brand-mint/70 px-2.5 py-0.5 text-xs font-bold text-brand-forest">{countdownLabel(a.appointment_date, a.appointment_time)}</span>
                        )}
                        {a.location && (
                          <p className="text-sm text-brand-muted inline-flex items-center gap-1 mt-0.5">
                            <Icon name="mapPin" className="w-3.5 h-3.5 text-primary" /> {a.location}
                          </p>
                        )}
                      </div>
                    </div>
                    <Badge>{a.status}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                compact
                icon="calendar"
                title="No upcoming appointments"
                description="Your clinic or doctor visits will appear here as reminders once the care team adds them."
              />
            )}
          </SectionCard>
        </div>

        {/* Right column: Emergency Contact Card & Recent Notifications */}
        <div className="space-y-6">
          {/* Emergency Contact Card */}
          <SectionCard
            title="Emergency Contact"
            subtitle="Primary person notified in an alert"
            icon="phone"
            action={<TextActionLink onClick={() => go('profile')}>Edit</TextActionLink>}
          >
            {contacts.error ? (
              <ErrorState error={contacts.error} onRetry={contacts.reload} />
            ) : !contacts.data ? (
              <Skeleton className="h-28" />
            ) : topContact ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-brand-canvas border border-brand-border p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-primary">Priority #{topContact.priority || 1}</span>
                    {topContact.relationship && (
                      <span className="badge bg-white border border-brand-border text-brand-forest text-xs py-0.5 px-2.5">
                        {topContact.relationship}
                      </span>
                    )}
                  </div>
                  <p className="text-xl font-extrabold text-brand-forest mt-2">{topContact.name}</p>
                  <p className="text-base font-semibold text-brand-muted mt-0.5 tabular-nums">{topContact.phone}</p>
                  {topContact.phone && (
                    <a
                      href={`tel:${topContact.phone}`}
                      className="btn-primary w-full mt-4 min-h-[48px] text-base"
                    >
                      <Icon name="phone" className="w-5 h-5" />
                      Call {topContact.name.split(' ')[0]}
                    </a>
                  )}
                </div>

                {emergencyContacts.length > 1 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-brand-muted">Backup contacts</p>
                    {emergencyContacts.slice(1, 3).map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl border border-brand-border px-3.5 py-2.5">
                        <div className="min-w-0">
                          <p className="font-bold text-brand-forest text-sm truncate">{c.priority}. {c.name}</p>
                          <p className="text-xs text-brand-muted truncate">{c.relationship} · {c.phone}</p>
                        </div>
                        {c.phone && (
                          <a
                            href={`tel:${c.phone}`}
                            aria-label={`Call ${c.name}`}
                            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-mint text-brand-forest hover:bg-[#c5e6dc]"
                          >
                            <Icon name="phone" className="w-4 h-4" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-xs text-brand-muted leading-relaxed bg-amber-50 border border-amber-200 rounded-xl p-3">
                  For life-threatening emergencies, always call your local emergency number directly.
                </p>
              </div>
            ) : (
              <EmptyState
                compact
                icon="phone"
                title="No emergency contact added"
                description="Add a trusted family member or friend so they can be reached immediately."
                action={
                  <button type="button" className="btn-primary btn-small" onClick={() => go('profile')}>
                    Add contact
                  </button>
                }
              />
            )}
          </SectionCard>

          {/* Recent Notifications */}
          <SectionCard
            title="Recent Updates"
            subtitle={unreadNotifs ? `${unreadNotifs} unread message${unreadNotifs === 1 ? '' : 's'}` : 'All caught up'}
            icon="bell"
            action={<TextActionLink onClick={() => go('notifications')}>All alerts</TextActionLink>}
          >
            {notifs.error ? (
              <ErrorState error={notifs.error} onRetry={notifs.reload} />
            ) : !notifs.data ? (
              <div className="space-y-3">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : recentNotifications.length ? (
              <ul className="space-y-2.5">
                {recentNotifications.map((n) => (
                  <li
                    key={n.id}
                    className={`rounded-xl border p-3.5 ${
                      n.status === 'unread' ? 'border-primary/30 bg-brand-mint/25' : 'border-brand-border/70 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-bold text-[15px] text-brand-forest leading-snug">{n.title}</p>
                      {n.status === 'unread' && (
                        <button
                          type="button"
                          onClick={() => markNotificationRead(n.id)}
                          className="text-xs font-bold text-primary hover:underline shrink-0 py-0.5"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                    <p className="text-sm text-brand-muted mt-1">{n.message}</p>
                    <p className="text-xs text-brand-muted/80 mt-1.5">{timeAgo(n.created_at)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact icon="bell" title="No notifications yet" description="Reminders and care updates will appear here." />
            )}
          </SectionCard>

          {/* Helpful quick link to Transport */}
          <div className="rounded-2xl border border-brand-border bg-white p-4 shadow-card flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-canvas text-primary">
                <Icon name="car" className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="font-bold text-brand-forest text-[15px]">Need a ride?</p>
                <p className="text-xs text-brand-muted truncate">Request transportation to appointments</p>
              </div>
            </div>
            <button type="button" className="btn-light btn-small shrink-0" onClick={() => go('transport')}>
              Open
            </button>
          </div>
        </div>
      </div>

      {/* Emergency SOS Confirmation Dialog */}
      {sosOpen && (
        <ConfirmDialog
          title="Send Emergency SOS?"
          confirmLabel="Send SOS Alert"
          danger
          busy={sosBusy}
          onCancel={() => setSosOpen(false)}
          onConfirm={sendSos}
          message={
            <div className="space-y-3 text-base">
              <p className="text-brand-forest">
                This will immediately send an alert to your emergency contacts{topContact ? ` (starting with ${topContact.name})` : ''}, your assigned caregiver, and the care coordinator.
              </p>
              <Field
                label="Brief message (optional)"
                textarea
                value={sosNote}
                onChange={(e) => setSosNote(e.target.value)}
              />
              <p className="text-xs text-brand-muted">
                Last recorded alerts: {(alerts.data?.alerts || []).filter((a) => isEmergencyActive(a.status)).length} active.
                This app does not replace emergency services.
              </p>
            </div>
          }
        />
      )}

      {/* Quick Request Assistance Modal */}
      {reqOpen && (
        <Modal title="Request Assistance" onClose={() => setReqOpen(false)}>
          <form className="space-y-4" onSubmit={submitQuickRequest}>
            <p className="text-sm text-brand-muted">
              Tell us what help you need and our coordinator will assign a caregiver.
            </p>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field
                label="Type of help"
                options={categoryOptions.length ? categoryOptions : ['Shopping', 'Home Care', 'Companionship', 'Medical Escort']}
                value={reqForm.category}
                onChange={(e) => setReqForm((f) => ({ ...f, category: e.target.value }))}
              />
              <Field
                label="How urgent?"
                options={[
                  { value: 'low', label: 'Low — anytime' },
                  { value: 'normal', label: 'Normal' },
                  { value: 'high', label: 'High — today' },
                  { value: 'urgent', label: 'Urgent — as soon as possible' },
                ]}
                value={reqForm.priority}
                onChange={(e) => setReqForm((f) => ({ ...f, priority: e.target.value }))}
              />
            </div>
            <Field
              label="What help do you need?"
              textarea
              required
              data-autofocus
              placeholder="Example: Please help pick up groceries and my pharmacy prescription."
              value={reqForm.description}
              onChange={(e) => setReqForm((f) => ({ ...f, description: e.target.value }))}
            />
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button type="button" className="btn-light btn-small" onClick={() => setReqOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary btn-small" disabled={reqBusy}>
                {reqBusy ? 'Sending…' : 'Send request'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {alerts.data?.alerts?.length > 0 && alerts.data.alerts.every((a) => !isEmergencyActive(a.status)) && (
        <p className="text-xs text-brand-muted text-right">
          Last emergency alert resolved {fmtDateTime(alerts.data.alerts[0]?.resolved_at || alerts.data.alerts[0]?.created_at)}
        </p>
      )}
    </div>
  );
}

export default ElderlyDashboard;
