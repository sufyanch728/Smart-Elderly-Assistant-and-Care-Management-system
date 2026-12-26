import React, { useMemo, useState } from 'react';
import { patch } from '../../api.js';
import { Badge, ErrorState, Skeleton, fmtDateTime, timeAgo, useData, useToast } from '../../ui.jsx';
import { Icon } from '../Icons.jsx';
import {
  ActiveEmergencyBanner,
  EmptyState,
  GreetingBanner,
  KpiCard,
  SectionCard,
  TextActionLink,
  fmtShortDate,
  fmtTime12,
  greetingForHour,
  useLocalNow,
  isToday,
  sortUpcomingAppointments,
  todayIso,
} from '../DashboardShared.jsx';

const AVAILABILITY_OPTIONS = [
  { id: 'available', label: 'Available', dot: 'bg-emerald-500', active: 'border-emerald-400 bg-emerald-50 text-emerald-900' },
  { id: 'busy', label: 'Busy', dot: 'bg-amber-500', active: 'border-amber-400 bg-amber-50 text-amber-900' },
  { id: 'offline', label: 'Offline', dot: 'bg-slate-400', active: 'border-slate-400 bg-slate-100 text-slate-800' },
];

export function CaregiverDashboard({ user, go }) {
  const now = useLocalNow(); // local computer clock, so the greeting changes while the page is open
  const tasks = useData('/api/tasks');
  const caregivers = useData('/api/caregivers');
  const appts = useData('/api/appointments');
  const trips = useData('/api/transport');
  const alerts = useData('/api/emergency');
  const feedback = useData('/api/feedback');
  const [toastNode, toast] = useToast();

  const [busyTaskId, setBusyTaskId] = useState(null);
  const [busyAvail, setBusyAvail] = useState(false);
  const [taskNotes, setTaskNotes] = useState({});
  const [tab, setTab] = useState('active'); // active | pending | in_progress | completed

  const myProfile = useMemo(
    () => (caregivers.data?.caregivers || []).find((c) => c.user_id === user.id || c.user?.id === user.id) || null,
    [caregivers.data, user.id]
  );

  const allTasks = tasks.data?.tasks || [];
  const pendingTasks = useMemo(() => allTasks.filter((t) => t.status === 'Assigned'), [allTasks]);
  const inProgressTasks = useMemo(
    () => allTasks.filter((t) => t.status === 'Accepted' || t.status === 'In Progress'),
    [allTasks]
  );
  const completedTasks = useMemo(() => allTasks.filter((t) => t.status === 'Completed'), [allTasks]);

  const displayedTasks = useMemo(() => {
    if (tab === 'pending') return pendingTasks;
    if (tab === 'in_progress') return inProgressTasks;
    if (tab === 'completed') return completedTasks;
    return [...inProgressTasks, ...pendingTasks];
  }, [tab, pendingTasks, inProgressTasks, completedTasks]);

  const upcomingAppts = useMemo(
    () => sortUpcomingAppointments(appts.data?.appointments || []).slice(0, 6),
    [appts.data]
  );

  const activeTrips = useMemo(
    () =>
      (trips.data?.trips || [])
        .filter((t) => !['Completed', 'Cancelled'].includes(t.status))
        .sort((a, b) => `${a.travel_date || ''} ${a.travel_time || ''}`.localeCompare(`${b.travel_date || ''} ${b.travel_time || ''}`)),
    [trips.data]
  );

  // Today's combined schedule (appointments + transport trips today, plus active care tasks).
  const todaySchedule = useMemo(() => {
    const today = todayIso();
    const items = [];
    for (const a of appts.data?.appointments || []) {
      if (a.status !== 'Cancelled' && isToday(a.appointment_date)) {
        items.push({
          id: `appt-${a.id}`,
          time: a.appointment_time || '09:00',
          kind: 'Appointment',
          icon: 'calendar',
          title: a.provider,
          subtitle: a.location || a.reason || 'Assigned elderly visit',
          status: a.status,
        });
      }
    }
    for (const tr of trips.data?.trips || []) {
      if (tr.status !== 'Cancelled' && tr.travel_date === today) {
        items.push({
          id: `trip-${tr.id}`,
          time: tr.travel_time || '09:00',
          kind: 'Transport',
          icon: 'car',
          title: tr.destination,
          subtitle: `Pickup: ${tr.pickup_location || 'Home'} · ${tr.elderly_name || ''}`,
          status: tr.status,
        });
      }
    }
    return items.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  }, [appts.data, trips.data]);

  const fbRows = feedback.data?.feedback || [];
  const avgRating = fbRows.length
    ? (fbRows.reduce((sum, f) => sum + Number(f.rating || 0), 0) / fbRows.length).toFixed(1)
    : null;

  async function setAvailability(next) {
    setBusyAvail(true);
    try {
      await patch('/api/caregivers/me/availability', { availability: next });
      toast(`Availability updated to ${next}.`);
      caregivers.reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusyAvail(false);
    }
  }

  async function updateTask(taskId, action) {
    setBusyTaskId(taskId);
    try {
      await patch(`/api/tasks/${taskId}/status`, {
        action,
        notes: taskNotes[taskId] !== undefined && taskNotes[taskId] !== '' ? taskNotes[taskId] : undefined,
      });
      const verb = action === 'accept' ? 'accepted' : action === 'start' ? 'started' : 'completed';
      toast(`Task marked ${verb}.`);
      setTaskNotes((n) => ({ ...n, [taskId]: '' }));
      tasks.reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusyTaskId(null);
    }
  }

  const currentAvailability = myProfile?.availability || 'available';

  return (
    <div className="space-y-6">
      {toastNode}

      {/* Greeting + Live Availability Control */}
      <GreetingBanner
        role="caregiver"
        title={`${greetingForHour(now)}, ${user.name}`}
        meta={myProfile?.specialization ? `Specialization: ${myProfile.specialization}` : undefined}
        subtitle="Manage your assigned care tasks, review today's schedule, and keep your availability up to date."
        actions={
          <div className="rounded-xl bg-white/10 border border-white/15 px-4 py-2.5 flex items-center gap-3">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                currentAvailability === 'available'
                  ? 'bg-emerald-300'
                  : currentAvailability === 'busy'
                  ? 'bg-amber-300'
                  : 'bg-slate-300'
              }`}
              aria-hidden="true"
            />
            <div className="text-sm">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-brand-mint/80">
                Status
              </span>
              <span className="font-bold text-white capitalize">{currentAvailability}</span>
            </div>
          </div>
        }
      />

      {/* Active Emergencies for assigned elderly */}
      <ActiveEmergencyBanner alerts={alerts.data?.alerts || []} onOpen={() => go('emergency')} />

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          icon="inbox"
          label="Pending Acceptance"
          value={tasks.data ? pendingTasks.length : '—'}
          subtext="Awaiting your response"
          tone="amber"
          onClick={() => setTab('pending')}
        />
        <KpiCard
          icon="play"
          label="In Progress"
          value={tasks.data ? inProgressTasks.length : '—'}
          subtext="Accepted or active now"
          tone="blue"
          onClick={() => setTab('in_progress')}
        />
        <KpiCard
          icon="checkCircle"
          label="Completed Tasks"
          value={tasks.data ? completedTasks.length : '—'}
          subtext={`${allTasks.length} total assigned`}
          tone="emerald"
          onClick={() => setTab('completed')}
        />
        <KpiCard
          icon="calendar"
          label="Today's Schedule"
          value={appts.data && trips.data ? todaySchedule.length : '—'}
          subtext={avgRating ? `${avgRating} ★ avg rating (${fbRows.length})` : `${upcomingAppts.length} upcoming visits`}
          tone="teal"
        />
      </div>

      {/* Main Content */}
      <div className="grid lg:grid-cols-3 gap-6">
        {/* Left 2 cols: Assigned Tasks with quick workflow actions */}
        <SectionCard
          title="Assigned Care Tasks"
          subtitle="Accept, start, add notes, and complete tasks"
          icon="tasks"
          className="lg:col-span-2"
          action={<TextActionLink onClick={() => go('tasks')}>Full task view</TextActionLink>}
        >
          {/* Filter tabs */}
          <div className="flex flex-wrap gap-2 mb-4" role="tablist" aria-label="Filter care tasks">
            {[
              { id: 'active', label: `Active (${pendingTasks.length + inProgressTasks.length})` },
              { id: 'pending', label: `Pending (${pendingTasks.length})` },
              { id: 'in_progress', label: `In Progress (${inProgressTasks.length})` },
              { id: 'completed', label: `Completed (${completedTasks.length})` },
            ].map((t) => {
              const selected = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(t.id)}
                  className={`rounded-xl px-3.5 py-2 text-sm font-bold transition-colors border ${
                    selected
                      ? 'bg-brand-forest text-white border-brand-forest'
                      : 'bg-brand-canvas text-brand-forest border-brand-border hover:bg-brand-mint/40'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {tasks.error ? (
            <ErrorState error={tasks.error} onRetry={tasks.reload} />
          ) : !tasks.data ? (
            <div className="space-y-3">
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
            </div>
          ) : displayedTasks.length ? (
            <ul className="space-y-3.5">
              {displayedTasks.map((t) => (
                <li key={t.id} className="rounded-xl border border-brand-border bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="text-base sm:text-lg font-extrabold text-brand-forest">
                        {t.category || 'Care Task'}
                      </h4>
                      <p className="text-sm text-brand-muted mt-0.5">{t.description}</p>
                    </div>
                    <Badge>{t.status}</Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-brand-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <Icon name="user" className="w-4 h-4 text-primary" />
                      <b className="text-brand-forest">{t.elderly_name || 'Assigned elderly'}</b>
                    </span>
                    {t.address && (
                      <span className="inline-flex items-center gap-1.5">
                        <Icon name="mapPin" className="w-4 h-4 text-primary" />
                        {t.address}
                      </span>
                    )}
                    {t.completed_at && (
                      <span>Completed {timeAgo(t.completed_at)}</span>
                    )}
                  </div>

                  {t.notes && (
                    <p className="rounded-xl bg-brand-canvas border border-brand-border/80 px-3 py-2 text-sm text-brand-forest">
                      <span className="font-semibold text-brand-muted">Notes:</span> {t.notes}
                    </p>
                  )}

                  {!['Completed', 'Cancelled'].includes(t.status) && (
                    <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-brand-border/60">
                      <input
                        className="input flex-1 min-h-[44px] py-2 text-sm"
                        placeholder="Add visit notes (optional)"
                        value={taskNotes[t.id] || ''}
                        onChange={(e) => setTaskNotes((n) => ({ ...n, [t.id]: e.target.value }))}
                        aria-label={`Notes for ${t.category || 'care task'}`}
                      />
                      <div className="flex gap-2 shrink-0">
                        {t.status === 'Assigned' && (
                          <button
                            type="button"
                            disabled={busyTaskId === t.id}
                            onClick={() => updateTask(t.id, 'accept')}
                            className="btn-primary btn-small"
                          >
                            <Icon name="check" className="w-4 h-4" />
                            {busyTaskId === t.id ? 'Updating…' : 'Accept'}
                          </button>
                        )}
                        {t.status === 'Accepted' && (
                          <button
                            type="button"
                            disabled={busyTaskId === t.id}
                            onClick={() => updateTask(t.id, 'start')}
                            className="btn-accent btn-small"
                          >
                            <Icon name="play" className="w-4 h-4" />
                            {busyTaskId === t.id ? 'Updating…' : 'Start Work'}
                          </button>
                        )}
                        {t.status === 'In Progress' && (
                          <button
                            type="button"
                            disabled={busyTaskId === t.id}
                            onClick={() => updateTask(t.id, 'complete')}
                            className="btn-primary btn-small"
                          >
                            <Icon name="checkCircle" className="w-4 h-4" />
                            {busyTaskId === t.id ? 'Saving…' : 'Complete'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              compact
              icon="tasks"
              title={`No ${tab === 'active' ? 'active' : tab.replace('_', ' ')} tasks`}
              description="When a coordinator assigns new tasks to you, they will appear here ready for action."
            />
          )}
        </SectionCard>

        {/* Right column: Availability Card, Today's Schedule, Upcoming Visits & Trips */}
        <div className="space-y-6">
          {/* Availability Information & Switcher */}
          <SectionCard
            title="My Availability"
            subtitle={myProfile ? `Account status: ${myProfile.status}` : 'Update your shift status'}
            icon="stethoscope"
          >
            {caregivers.error ? (
              <ErrorState error={caregivers.error} onRetry={caregivers.reload} />
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  {AVAILABILITY_OPTIONS.map((opt) => {
                    const active = currentAvailability === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={busyAvail}
                        aria-pressed={active}
                        onClick={() => setAvailability(opt.id)}
                        className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3 text-xs sm:text-sm font-bold transition-colors disabled:opacity-50 ${
                          active
                            ? opt.active
                            : 'border-brand-border bg-white text-brand-muted hover:bg-brand-canvas'
                        }`}
                      >
                        <span className={`h-2.5 w-2.5 rounded-full ${opt.dot}`} aria-hidden="true" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-brand-muted leading-relaxed">
                  Coordinators see this status when assigning urgent and routine assistance requests.
                </p>
              </div>
            )}
          </SectionCard>

          {/* Today's Schedule */}
          <SectionCard
            title="Today's Schedule"
            subtitle={new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
            icon="clock"
          >
            {todaySchedule.length ? (
              <ul className="space-y-2.5">
                {todaySchedule.map((item) => (
                  <li key={item.id} className="flex items-start gap-3 rounded-xl border border-brand-border bg-brand-canvas/40 p-3">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white border border-brand-border text-primary">
                      <Icon name={item.icon} className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-primary tabular-nums">{fmtTime12(item.time)}</span>
                        <Badge>{item.status}</Badge>
                      </div>
                      <p className="font-bold text-sm text-brand-forest truncate mt-0.5">{item.title}</p>
                      <p className="text-xs text-brand-muted truncate">{item.subtitle}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                compact
                icon="calendar"
                title="Clear calendar today"
                description={pendingTasks.length + inProgressTasks.length > 0 ? `You still have ${pendingTasks.length + inProgressTasks.length} care task(s) to focus on.` : 'No appointments or trips scheduled for today.'}
              />
            )}
          </SectionCard>

          {/* Upcoming Appointments & Trips */}
          <SectionCard
            title="Upcoming Assignments"
            subtitle="Appointments & assigned transport"
            icon="calendar"
            action={<TextActionLink onClick={() => go('appointments')}>All reminders</TextActionLink>}
          >
            {upcomingAppts.length || activeTrips.length ? (
              <ul className="divide-y divide-brand-border/60">
                {upcomingAppts.slice(0, 3).map((a) => (
                  <li key={`a-${a.id}`} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-brand-forest truncate">{a.provider}{a.elderly_name ? ` · ${a.elderly_name}` : ''}</p>
                      <p className="text-xs text-brand-muted">
                        {fmtShortDate(a.appointment_date)} at {fmtTime12(a.appointment_time)}{a.reason ? ` · ${a.reason}` : ''}
                      </p>
                    </div>
                    <Badge>{a.status}</Badge>
                  </li>
                ))}
                {activeTrips.slice(0, 3).map((tr) => (
                  <li key={`t-${tr.id}`} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-brand-forest truncate">Trip: {tr.destination}</p>
                      <p className="text-xs text-brand-muted">
                        {fmtShortDate(tr.travel_date)} at {fmtTime12(tr.travel_time)} · {tr.elderly_name}
                      </p>
                    </div>
                    <Badge>{tr.status}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact icon="car" title="No upcoming visits or trips" />
            )}
          </SectionCard>
        </div>
      </div>

      {/* Feedback summary strip (only if caregiver has ratings) */}
      {fbRows.length > 0 && (
        <SectionCard
          title="Recent Care Feedback"
          subtitle={`Average rating: ${avgRating} / 5 across ${fbRows.length} review${fbRows.length === 1 ? '' : 's'}`}
          icon="star"
        >
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {fbRows.slice(0, 3).map((f) => (
              <div key={f.id} className="rounded-xl border border-brand-border bg-brand-canvas/40 p-3.5">
                <p className="text-base font-extrabold text-amber-600" aria-label={`${f.rating} out of 5 stars`}>
                  {'★'.repeat(Number(f.rating))}{'☆'.repeat(5 - Number(f.rating))}
                </p>
                <p className="text-sm text-brand-forest mt-1">{f.comments || 'No written comment'}</p>
                <p className="text-xs text-brand-muted mt-1.5">{fmtDateTime(f.created_at)}</p>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
    </div>
  );
}

export default CaregiverDashboard;
