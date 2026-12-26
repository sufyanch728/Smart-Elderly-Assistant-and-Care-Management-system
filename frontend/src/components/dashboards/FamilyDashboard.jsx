import React, { useMemo, useState } from 'react';
import { post } from '../../api.js';
import {
  Badge,
  ConfirmDialog,
  ErrorState,
  Field,
  Skeleton,
  fmtDateTime,
  timeAgo,
  useData,
  useToast,
} from '../../ui.jsx';
import { Icon } from '../Icons.jsx';
import { countdownLabel } from '../../time.js';
import { Avatar } from '../Avatar.jsx';
import {
  ActiveEmergencyBanner,
  EmptyState,
  GreetingBanner,
  KpiCard,
  PriorityBadge,
  RequestStepper,
  SectionCard,
  TextActionLink,
  fmtShortDate,
  fmtTime12,
  isEmergencyActive,
  greetingForHour,
  useLocalNow,
  sortUpcomingAppointments,
} from '../DashboardShared.jsx';

export function FamilyDashboard({ user, go, profiles = [], onNotificationsChanged }) {
  const now = useLocalNow(); // local computer clock, so the greeting changes while the page is open
  const [selectedId, setSelectedId] = useState('');
  const [sosOpen, setSosOpen] = useState(false);
  const [sosBusy, setSosBusy] = useState(false);
  const [sosNote, setSosNote] = useState('Family member triggered an emergency SOS check.');
  const [toastNode, toast] = useToast();

  // Strictly scoped to profiles returned by GET /api/profiles (which filters by family_members.user_id).
  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === selectedId) || profiles[0] || null,
    [profiles, selectedId]
  );
  const pid = activeProfile?.id || '';

  const reqs = useData('/api/requests');
  const meds = useData('/api/medications');
  const medRecords = useData('/api/medication-records');
  const appts = useData('/api/appointments');
  const alerts = useData('/api/emergency');
  const trips = useData('/api/transport');
  const contacts = useData('/api/contacts');
  const notifs = useData('/api/notifications');

  // Filter every dataset strictly to the selected linked elderly profile.
  const pReqs = useMemo(
    () => (reqs.data?.requests || []).filter((r) => !pid || r.elderly_id === pid),
    [reqs.data, pid]
  );
  const pMeds = useMemo(
    () => (meds.data?.medications || []).filter((m) => !pid || m.elderly_id === pid),
    [meds.data, pid]
  );
  const pMedRecords = useMemo(
    () => (medRecords.data?.records || []).filter((r) => !pid || r.elderly_id === pid),
    [medRecords.data, pid]
  );
  const pAppts = useMemo(
    () => sortUpcomingAppointments((appts.data?.appointments || []).filter((a) => !pid || a.elderly_id === pid)),
    [appts.data, pid]
  );
  const pAlerts = useMemo(
    () => (alerts.data?.alerts || []).filter((a) => !pid || a.elderly_id === pid),
    [alerts.data, pid]
  );
  const pTrips = useMemo(
    () => (trips.data?.trips || []).filter((t) => !pid || t.elderly_id === pid),
    [trips.data, pid]
  );
  const pContacts = useMemo(
    () =>
      (contacts.data?.contacts || [])
        .filter((c) => !pid || c.elderly_id === pid)
        .sort((a, b) => Number(a.priority || 99) - Number(b.priority || 99)),
    [contacts.data, pid]
  );

  // Unified chronological Care Activity Timeline from real records.
  const timeline = useMemo(() => {
    const medNameById = Object.fromEntries(pMeds.map((m) => [m.id, m.name]));
    const events = [];

    for (const r of pReqs) {
      events.push({
        id: `req-${r.id}`,
        ts: r.completed_at || r.updated_at || r.created_at,
        icon: 'requests',
        tone: 'bg-sky-50 text-sky-800 border-sky-200',
        title: `Assistance request: ${r.category}`,
        detail: `${r.description} · Status: ${r.status}${r.caregiver_name ? ` · Caregiver: ${r.caregiver_name}` : ''}`,
      });
    }
    for (const rec of pMedRecords) {
      const mName = medNameById[rec.medication_id] || 'Medication';
      events.push({
        id: `med-${rec.id}`,
        ts: rec.recorded_at || rec.created_at,
        icon: 'pill',
        tone: rec.status === 'taken' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200',
        title: `${mName} marked ${rec.status}`,
        detail: `Recorded ${fmtDateTime(rec.recorded_at || rec.created_at)}`,
      });
    }
    for (const a of (appts.data?.appointments || []).filter((x) => !pid || x.elderly_id === pid)) {
      events.push({
        id: `appt-${a.id}`,
        ts: a.updated_at || a.created_at || (a.appointment_date ? `${a.appointment_date}T${a.appointment_time || '09:00'}` : ''),
        icon: 'calendar',
        tone: 'bg-brand-mint/50 text-brand-forest border-brand-border',
        title: `Appointment: ${a.provider}`,
        detail: `${fmtShortDate(a.appointment_date)} at ${fmtTime12(a.appointment_time)} · ${a.status}`,
      });
    }
    for (const al of pAlerts) {
      events.push({
        id: `alert-${al.id}`,
        ts: al.created_at,
        icon: 'siren',
        tone: isEmergencyActive(al.status) ? 'bg-red-100 text-danger border-red-200' : 'bg-slate-100 text-slate-700 border-slate-200',
        title: `Emergency ${al.alert_type} (${al.status})`,
        detail: al.outcome ? `${al.description} — Outcome: ${al.outcome}` : al.description,
      });
    }
    for (const t of pTrips) {
      events.push({
        id: `trip-${t.id}`,
        ts: t.updated_at || t.created_at,
        icon: 'car',
        tone: 'bg-purple-50 text-purple-800 border-purple-200',
        title: `Transport: ${t.destination}`,
        detail: `${fmtShortDate(t.travel_date)} at ${fmtTime12(t.travel_time)} · ${t.status}${t.caregiver_name ? ` · Caregiver: ${t.caregiver_name}` : ''}`,
      });
    }

    return events
      .filter((e) => e.ts)
      .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
      .slice(0, 10);
  }, [pReqs, pMedRecords, pMeds, appts.data, pid, pAlerts, pTrips]);

  const activeRequests = pReqs.filter((r) => !['Completed', 'Cancelled'].includes(r.status));
  const activeAlerts = pAlerts.filter((a) => isEmergencyActive(a.status));
  const takenCount = pMedRecords.filter((r) => r.status === 'taken').length;
  const skippedCount = pMedRecords.filter((r) => r.status === 'skipped').length;
  const adherenceRate = takenCount + skippedCount > 0 ? Math.round((takenCount / (takenCount + skippedCount)) * 100) : null;

  const recentUpdates = useMemo(
    () =>
      [...(notifs.data?.notifications || [])]
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
        .slice(0, 6),
    [notifs.data]
  );

  async function sendSos() {
    if (!pid) return;
    setSosBusy(true);
    try {
      await post('/api/emergency', {
        elderly_id: pid,
        alert_type: 'SOS',
        description: sosNote.trim() || 'Emergency alert triggered by family member.',
      });
      setSosOpen(false);
      toast(`Emergency SOS sent for ${activeProfile?.name}.`);
      alerts.reload();
      notifs.reload();
      onNotificationsChanged?.();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSosBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {toastNode}

      <GreetingBanner
        role="family"
        title={`${greetingForHour(now)}, ${user.name}`}
        subtitle={
          profiles.length
            ? `Monitoring care for ${profiles.length} linked elderly profile${profiles.length === 1 ? '' : 's'}.`
            : 'Stay connected with your loved ones’ daily care, medications, and alerts.'
        }
        actions={
          activeProfile && (
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                className="btn bg-white text-brand-forest hover:bg-brand-mint min-h-[44px] px-4 text-sm font-bold"
                onClick={() => go('requests')}
              >
                <Icon name="plus" className="w-4 h-4" />
                Request Help
              </button>
              <button
                type="button"
                className="btn-danger btn-small"
                onClick={() => setSosOpen(true)}
              >
                <Icon name="siren" className="w-4 h-4" />
                Send SOS
              </button>
            </div>
          )
        }
      />

      {/* Empty state if no linked elderly profiles */}
      {!profiles.length ? (
        <SectionCard title="Linked Elderly Profiles" icon="users">
          <EmptyState
            icon="lock"
            title="No linked elderly profiles yet"
            description="For privacy and security, family members can only view elderly profiles explicitly linked to their account. Ask your loved one or a care coordinator to link your account from Profile & Contacts."
          />
        </SectionCard>
      ) : (
        <>
          {/* Linked Elderly Profile Switcher */}
          {profiles.length > 1 && (
            <section className="rounded-2xl border border-brand-border bg-white p-4 shadow-card" aria-label="Select linked elderly profile">
              <p className="text-xs font-bold uppercase tracking-wider text-brand-muted mb-3">
                Linked Elderly Profiles ({profiles.length})
              </p>
              <div className="flex flex-wrap gap-2.5">
                {profiles.map((p) => {
                  const active = p.id === activeProfile?.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedId(p.id)}
                      aria-pressed={active}
                      className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-primary bg-brand-mint/50 text-brand-forest shadow-sm'
                          : 'border-brand-border bg-white text-brand-muted hover:bg-brand-canvas'
                      }`}
                    >
                      <Avatar name={p.name} src={p.user?.avatar_url} alt="" className={`h-8 w-8 rounded-full text-xs ${active ? 'bg-primary text-white' : 'bg-brand-canvas text-brand-forest'}`} />
                      <span className="font-bold text-sm text-brand-forest">{p.name || 'Elderly profile'}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Emergency Alert Banner (scoped strictly to linked profiles) */}
          <ActiveEmergencyBanner alerts={activeAlerts} onOpen={() => go('emergency')} />

          {/* Elderly Profile Overview + KPI Summary */}
          <div className="grid lg:grid-cols-3 gap-6">
            {/* Profile Overview Card */}
            <section className="lg:col-span-1 rounded-2xl border border-brand-border bg-white p-5 shadow-card flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={activeProfile.name} src={activeProfile.user?.avatar_url} className="h-12 w-12 rounded-2xl bg-brand-forest text-white text-base" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase tracking-wider text-primary">Profile Overview</p>
                      <h3 className="text-xl font-extrabold text-brand-forest truncate">{activeProfile.name}</h3>
                    </div>
                  </div>
                  {activeProfile.blood_group && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2.5 py-1 text-xs font-bold text-red-900 shrink-0">
                      <Icon name="droplet" className="w-3.5 h-3.5" /> {activeProfile.blood_group}
                    </span>
                  )}
                </div>

                <dl className="mt-4 space-y-2.5 text-sm">
                  {activeProfile.phone && (
                    <div className="flex items-center gap-2.5 text-brand-forest">
                      <Icon name="phone" className="w-4 h-4 text-primary" />
                      <a href={`tel:${activeProfile.phone}`} className="font-semibold hover:underline tabular-nums">
                        {activeProfile.phone}
                      </a>
                    </div>
                  )}
                  {activeProfile.address && (
                    <div className="flex items-start gap-2.5 text-brand-muted">
                      <Icon name="mapPin" className="w-4 h-4 text-primary mt-0.5" />
                      <span>{activeProfile.address}</span>
                    </div>
                  )}
                  {activeProfile.date_of_birth && (
                    <div className="flex items-center gap-2.5 text-brand-muted">
                      <Icon name="calendar" className="w-4 h-4 text-primary" />
                      <span>DOB: {activeProfile.date_of_birth}</span>
                    </div>
                  )}
                </dl>

                {activeProfile.assistance_requirements && (
                  <div className="mt-4 rounded-xl bg-brand-canvas border border-brand-border/80 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-brand-muted">Assistance Needs</p>
                    <p className="text-sm text-brand-forest mt-1">{activeProfile.assistance_requirements}</p>
                  </div>
                )}

                {activeProfile.emergency_notes && (
                  <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-900">Emergency Notes</p>
                    <p className="text-sm text-amber-950 mt-1">{activeProfile.emergency_notes}</p>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-brand-border/70 flex items-center justify-between gap-2">
                <span className="text-xs text-brand-muted">
                  {pContacts.length} emergency contact{pContacts.length === 1 ? '' : 's'}
                </span>
                <TextActionLink onClick={() => go('profile')}>Manage profile</TextActionLink>
              </div>
            </section>

            {/* KPIs Grid */}
            <div className="lg:col-span-2 grid sm:grid-cols-2 gap-4">
              <KpiCard
                icon="requests"
                label="Active Requests"
                value={reqs.data ? activeRequests.length : '—'}
                subtext={`${pReqs.length} total request${pReqs.length === 1 ? '' : 's'}`}
                tone="blue"
                onClick={() => go('requests')}
              />
              <KpiCard
                icon="pill"
                label="Active Medications"
                value={meds.data ? pMeds.filter((m) => m.reminder_status === 'active').length : '—'}
                subtext={adherenceRate !== null ? `${adherenceRate}% recorded taken` : 'No dose logs yet'}
                tone="emerald"
                onClick={() => go('medications')}
              />
              <KpiCard
                icon="calendar"
                label="Upcoming Appointments"
                value={appts.data ? pAppts.length : '—'}
                subtext={pAppts[0] ? `Next: ${fmtShortDate(pAppts[0].appointment_date)} at ${fmtTime12(pAppts[0].appointment_time)}` : 'None scheduled'}
                tone="teal"
                onClick={() => go('appointments')}
              />
              <KpiCard
                icon="siren"
                label="Active Emergencies"
                value={alerts.data ? activeAlerts.length : '—'}
                subtext={`${pAlerts.length} alert${pAlerts.length === 1 ? '' : 's'} recorded`}
                tone="neutral"
                alertWhenPositive
                onClick={() => go('emergency')}
              />
            </div>
          </div>

          {/* Main Grid: Care Activity Timeline + Right Rail */}
          <div className="grid lg:grid-cols-3 gap-6">
            {/* Care Activity Timeline */}
            <SectionCard
              title="Care Activity Timeline"
              subtitle={`Recent events for ${activeProfile.name}`}
              icon="activity"
              className="lg:col-span-2"
            >
              {reqs.error || meds.error || appts.error ? (
                <ErrorState error={reqs.error || meds.error || appts.error} onRetry={() => { reqs.reload(); meds.reload(); appts.reload(); }} />
              ) : !reqs.data || !meds.data ? (
                <div className="space-y-3">
                  <Skeleton className="h-16" />
                  <Skeleton className="h-16" />
                  <Skeleton className="h-16" />
                </div>
              ) : timeline.length ? (
                <ol className="relative space-y-4 before:absolute before:left-[19px] before:top-3 before:bottom-3 before:w-px before:bg-brand-border">
                  {timeline.map((ev) => (
                    <li key={ev.id} className="relative flex items-start gap-4">
                      <span className={`relative z-10 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${ev.tone}`}>
                        <Icon name={ev.icon} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1 pt-0.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="font-bold text-sm sm:text-[15px] text-brand-forest">{ev.title}</p>
                          <span className="text-xs text-brand-muted whitespace-nowrap">{timeAgo(ev.ts)}</span>
                        </div>
                        <p className="text-sm text-brand-muted mt-0.5 leading-snug">{ev.detail}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <EmptyState
                  compact
                  icon="activity"
                  title="No care activity recorded yet"
                  description="Medication logs, requests, appointments, and alerts for this profile will appear chronologically here."
                />
              )}
            </SectionCard>

            {/* Right Rail: Recent Updates & Emergency Notifications */}
            <div className="space-y-6">
              <SectionCard
                title="Medication Reminders"
                subtitle="Daily prescriptions"
                icon="pill"
                action={<TextActionLink onClick={() => go('medications')}>Open</TextActionLink>}
              >
                {pMeds.length ? (
                  <ul className="space-y-2.5">
                    {pMeds.slice(0, 5).map((m) => (
                      <li key={m.id} className="rounded-xl border border-brand-border/80 bg-brand-canvas/40 p-3 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-brand-forest truncate">{m.name}</p>
                          <p className="text-xs text-brand-muted">{m.dosage} · {fmtTime12(m.schedule_time)}</p>
                          {m.last_record && (
                            <p className="text-[11px] text-brand-muted mt-1">
                              Last: <b className="capitalize text-brand-forest">{m.last_record.status}</b> ({timeAgo(m.last_record.recorded_at)})
                            </p>
                          )}
                        </div>
                        <Badge>{m.reminder_status}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState compact icon="pill" title="No medications listed" />
                )}
              </SectionCard>

              <SectionCard
                title="Recent Updates"
                subtitle="Notifications & alerts"
                icon="bell"
                action={<TextActionLink onClick={() => go('notifications')}>All</TextActionLink>}
              >
                {recentUpdates.length ? (
                  <ul className="divide-y divide-brand-border/60">
                    {recentUpdates.map((n) => (
                      <li key={n.id} className="py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold text-brand-forest leading-snug">{n.title}</p>
                          {n.status === 'unread' && (
                            <span className="mt-1.5 h-2 w-2 rounded-full bg-primary shrink-0" aria-label="Unread" />
                          )}
                        </div>
                        <p className="text-xs text-brand-muted mt-0.5 line-clamp-2">{n.message}</p>
                        <p className="text-[11px] text-brand-muted/80 mt-1">{timeAgo(n.created_at)}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState compact icon="bell" title="No notifications yet" />
                )}
              </SectionCard>
            </div>
          </div>

          {/* Bottom Grid: Assistance Requests Status & Upcoming Appointments */}
          <div className="grid lg:grid-cols-2 gap-6">
            <SectionCard
              title="Assistance Request Status"
              subtitle={`Current requests for ${activeProfile.name}`}
              icon="requests"
              action={<TextActionLink onClick={() => go('requests')}>Manage</TextActionLink>}
            >
              {pReqs.length ? (
                <ul className="space-y-3">
                  {pReqs.slice(0, 4).map((r) => (
                    <li key={r.id} className="rounded-xl border border-brand-border p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-brand-forest">{r.category}</span>
                            <PriorityBadge priority={r.priority} />
                          </div>
                          <p className="text-sm text-brand-muted mt-0.5 line-clamp-2">{r.description}</p>
                        </div>
                        <Badge>{r.status}</Badge>
                      </div>
                      <RequestStepper status={r.status} />
                      <p className="text-xs text-brand-muted mt-2.5">
                        {r.caregiver_name ? <>Caregiver: <b className="text-brand-forest">{r.caregiver_name}</b></> : 'Pending caregiver assignment'}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact icon="requests" title="No assistance requests" description="Submit a request whenever daily support is needed." />
              )}
            </SectionCard>

            <SectionCard
              title="Upcoming Appointments"
              subtitle={`Scheduled visits for ${activeProfile.name}`}
              icon="calendar"
              action={<TextActionLink onClick={() => go('appointments')}>All reminders</TextActionLink>}
            >
              {pAppts.length ? (
                <ul className="divide-y divide-brand-border/70">
                  {pAppts.slice(0, 5).map((a) => (
                    <li key={a.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="rounded-xl bg-brand-canvas border border-brand-border px-3 py-1.5 text-center shrink-0 min-w-[74px]">
                          <span className="block text-[11px] font-bold uppercase text-primary">{fmtShortDate(a.appointment_date)}</span>
                          <span className="block text-xs font-extrabold tabular-nums text-brand-forest">{fmtTime12(a.appointment_time)}</span>
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-brand-forest truncate">{a.provider}</p>
                          <p className="text-xs text-brand-muted truncate">{a.reason || 'Scheduled visit'}{a.location ? ` · ${a.location}` : ''}</p>
                          {countdownLabel(a.appointment_date, a.appointment_time) && (
                          <span className="inline-block mt-0.5 rounded-full bg-brand-mint/70 px-2 py-0.5 text-[11px] font-bold text-brand-forest">{countdownLabel(a.appointment_date, a.appointment_time)}</span>
                        )}
                        </div>
                      </div>
                      <Badge>{a.status}</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact icon="calendar" title="No upcoming appointments" description="Upcoming doctor visits will show here." />
              )}
            </SectionCard>
          </div>

          {sosOpen && (
            <ConfirmDialog
              title={`Send SOS for ${activeProfile.name}?`}
              confirmLabel="Send SOS Alert"
              danger
              busy={sosBusy}
              onCancel={() => setSosOpen(false)}
              onConfirm={sendSos}
              message={
                <div className="space-y-3 text-base">
                  <p>
                    This notifies emergency contacts, any assigned caregiver, and the care coordinator immediately.
                  </p>
                  <Field
                    label="Alert details"
                    textarea
                    value={sosNote}
                    onChange={(e) => setSosNote(e.target.value)}
                  />
                </div>
              }
            />
          )}
        </>
      )}
    </div>
  );
}

export default FamilyDashboard;
