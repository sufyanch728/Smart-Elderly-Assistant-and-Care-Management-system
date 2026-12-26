import React, { useMemo, useState } from 'react';
import { post } from '../../api.js';
import { Badge, ErrorState, Skeleton, timeAgo, useData, useToast } from '../../ui.jsx';
import { Icon } from '../Icons.jsx';
import { Avatar } from '../Avatar.jsx';
import { AppointmentReminders } from '../AppointmentReminders.jsx';
import {
  ActiveEmergencyBanner,
  DonutChart,
  EmptyState,
  GreetingBanner,
  HBarChart,
  KpiCard,
  PriorityBadge,
  SectionCard,
  TextActionLink,
  fmtShortDate,
  fmtTime12,
  greetingForHour,
  useLocalNow,
  isEmergencyActive,
} from '../DashboardShared.jsx';

export function CoordinatorDashboard({ user, go }) {
  const now = useLocalNow(); // local computer clock, so the greeting changes while the page is open
  const reqs = useData('/api/requests');
  const tasks = useData('/api/tasks');
  const caregivers = useData('/api/caregivers');
  const appts = useData('/api/appointments');
  const alerts = useData('/api/emergency');
  const trips = useData('/api/transport');
  const [toastNode, toast] = useToast();

  const [assignPick, setAssignPick] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [schedBusy, setSchedBusy] = useState(false);
  const [queueFilter, setQueueFilter] = useState('unassigned'); // unassigned | urgent | all

  const allReqs = reqs.data?.requests || [];
  const allTasks = tasks.data?.tasks || [];
  const allCaregivers = caregivers.data?.caregivers || [];
  const approvedCaregivers = useMemo(
    () => allCaregivers.filter((c) => c.status === 'approved'),
    [allCaregivers]
  );

  const pendingReqs = useMemo(() => allReqs.filter((r) => r.status === 'Submitted'), [allReqs]);
  const unassignedReqs = useMemo(
    () => allReqs.filter((r) => !r.assigned_caregiver_id && r.status === 'Submitted'),
    [allReqs]
  );
  const urgentReqs = useMemo(
    () => allReqs.filter((r) => (r.priority === 'urgent' || r.priority === 'high') && !['Completed', 'Cancelled'].includes(r.status)),
    [allReqs]
  );
  const activeCaregivers = useMemo(
    () => approvedCaregivers.filter((c) => c.availability === 'available' || c.availability === 'busy'),
    [approvedCaregivers]
  );
  const activeAlerts = (alerts.data?.alerts || []).filter((a) => isEmergencyActive(a.status));

  const priorityRank = { urgent: 0, high: 1, normal: 2, low: 3 };
  const queueItems = useMemo(() => {
    let list = [...allReqs];
    if (queueFilter === 'unassigned') list = list.filter((r) => ['Submitted', 'Assigned'].includes(r.status));
    else if (queueFilter === 'urgent') list = urgentReqs;
    return list.sort((a, b) => {
      const pd = (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2);
      if (pd !== 0) return pd;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
  }, [allReqs, queueFilter, urgentReqs]);

  // Real caregiver workload computed from /api/tasks + /api/caregivers.
  const caregiverWorkload = useMemo(() => {
    return approvedCaregivers
      .map((cg) => {
        const cgTasks = allTasks.filter((t) => t.caregiver_id === cg.id);
        const active = cgTasks.filter((t) => ['Assigned', 'Accepted', 'In Progress'].includes(t.status)).length;
        const completed = cgTasks.filter((t) => t.status === 'Completed').length;
        return { ...cg, activeTasks: active, completedTasks: completed, totalTasks: cgTasks.length };
      })
      .sort((a, b) => b.activeTasks - a.activeTasks || String(a.name || '').localeCompare(String(b.name || '')));
  }, [approvedCaregivers, allTasks]);

  // Operational chart datasets
  const requestsByStatus = useMemo(() => {
    const counts = { Submitted: 0, Assigned: 0, 'In Progress': 0, Completed: 0, Cancelled: 0 };
    for (const r of allReqs) counts[r.status] = (counts[r.status] || 0) + 1;
    return [
      { label: 'Submitted', value: counts.Submitted, color: 'bg-sky-600' },
      { label: 'Assigned', value: counts.Assigned, color: 'bg-indigo-600' },
      { label: 'In Progress', value: counts['In Progress'], color: 'bg-amber-500' },
      { label: 'Completed', value: counts.Completed, color: 'bg-primary' },
      { label: 'Cancelled', value: counts.Cancelled, color: 'bg-slate-400' },
    ];
  }, [allReqs]);

  const requestsByPriority = useMemo(() => {
    const counts = { urgent: 0, high: 0, normal: 0, low: 0 };
    for (const r of allReqs) {
      const k = String(r.priority || 'normal').toLowerCase();
      counts[k] = (counts[k] || 0) + 1;
    }
    return [
      { label: 'Urgent', value: counts.urgent, color: '#b93838' },
      { label: 'High', value: counts.high, color: '#e6a229' },
      { label: 'Normal', value: counts.normal, color: '#087f68' },
      { label: 'Low', value: counts.low, color: '#7ea89d' },
    ];
  }, [allReqs]);

  const tasksByStatus = useMemo(() => {
    const counts = { Assigned: 0, Accepted: 0, 'In Progress': 0, Completed: 0, Cancelled: 0 };
    for (const t of allTasks) counts[t.status] = (counts[t.status] || 0) + 1;
    return Object.entries(counts).map(([label, value]) => ({ label, value }));
  }, [allTasks]);

  const recentActivity = useMemo(
    () =>
      [...allReqs]
        .sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')))
        .slice(0, 6),
    [allReqs]
  );

  const openTrips = (trips.data?.trips || []).filter((t) => !['Completed', 'Cancelled'].includes(t.status));

  async function assignRequest(reqId) {
    const caregiverId = assignPick[reqId];
    if (!caregiverId) {
      toast('Select an approved caregiver first.', 'error');
      return;
    }
    setBusyId(reqId);
    try {
      await post(`/api/requests/${reqId}/assign`, { caregiver_id: caregiverId });
      toast('Request assigned and caregiver notified.');
      reqs.reload();
      tasks.reload();
      caregivers.reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function runScheduler() {
    setSchedBusy(true);
    try {
      const d = await post('/api/scheduler/run');
      toast(`${d.message}. Created ${d.created} notification(s).`);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSchedBusy(false);
    }
  }

  function refreshAll() {
    reqs.reload();
    tasks.reload();
    caregivers.reload();
    alerts.reload();
    trips.reload();
  }

  return (
    <div className="space-y-6">
      {toastNode}

      <GreetingBanner
        role="coordinator"
        title={`${greetingForHour(now)}, ${user.name}`}
        subtitle="Operations command center for request triage, caregiver dispatch, workload balance, and live emergencies."
        actions={
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={schedBusy}
              onClick={runScheduler}
              className="btn bg-white text-brand-forest hover:bg-brand-mint min-h-[44px] px-4 text-sm font-bold"
            >
              <Icon name="bell" className="w-4 h-4" />
              {schedBusy ? 'Running…' : 'Run Reminders'}
            </button>
            <button
              type="button"
              onClick={refreshAll}
              className="btn border border-white/25 bg-white/10 hover:bg-white/20 text-white min-h-[44px] px-4 text-sm font-bold"
            >
              <Icon name="refresh" className="w-4 h-4" />
              Refresh
            </button>
          </div>
        }
      />

      {/* Emergency Banner */}
      <ActiveEmergencyBanner alerts={activeAlerts} onOpen={() => go('emergency')} />

      {/* Operational KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <KpiCard
          icon="requests"
          label="Total Requests"
          value={reqs.data ? allReqs.length : '—'}
          subtext="All time"
          tone="neutral"
          onClick={() => go('requests')}
        />
        <KpiCard
          icon="clock"
          label="Pending"
          value={reqs.data ? pendingReqs.length : '—'}
          subtext="Submitted status"
          tone="blue"
          onClick={() => setQueueFilter('unassigned')}
        />
        <KpiCard
          icon="inbox"
          label="Unassigned"
          value={reqs.data ? unassignedReqs.length : '—'}
          subtext="Need caregiver"
          tone={unassignedReqs.length > 0 ? 'amber' : 'teal'}
          onClick={() => setQueueFilter('unassigned')}
        />
        <KpiCard
          icon="stethoscope"
          label="Active Caregivers"
          value={caregivers.data ? activeCaregivers.length : '—'}
          subtext={`${approvedCaregivers.length} approved`}
          tone="emerald"
        />
        <KpiCard
          icon="alert"
          label="Urgent / High"
          value={reqs.data ? urgentReqs.length : '—'}
          subtext="Open priority items"
          tone={urgentReqs.length > 0 ? 'danger' : 'neutral'}
          onClick={() => setQueueFilter('urgent')}
        />
        <KpiCard
          icon="siren"
          label="Active SOS"
          value={alerts.data ? activeAlerts.length : '—'}
          subtext={`${openTrips.length} open trip${openTrips.length === 1 ? '' : 's'}`}
          tone="neutral"
          alertWhenPositive
          onClick={() => go('emergency')}
        />
      </div>

      {/* Assignment Console + Caregiver Workload */}
      <div className="grid lg:grid-cols-3 gap-6">
        <SectionCard
          title="Request Assignment Console"
          subtitle="Triage and assign open requests to approved caregivers"
          icon="tasks"
          className="lg:col-span-2"
          action={<TextActionLink onClick={() => go('requests')}>All requests</TextActionLink>}
        >
          <div className="flex flex-wrap gap-2 mb-4" role="tablist" aria-label="Filter triage queue">
            {[
              { id: 'unassigned', label: `Assignment queue (${allReqs.filter((r) => ['Submitted', 'Assigned'].includes(r.status)).length})` },
              { id: 'urgent', label: `Urgent & High (${urgentReqs.length})` },
              { id: 'all', label: `All (${allReqs.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={queueFilter === t.id}
                onClick={() => setQueueFilter(t.id)}
                className={`rounded-xl px-3.5 py-2 text-xs sm:text-sm font-bold border transition-colors ${
                  queueFilter === t.id
                    ? 'bg-brand-forest text-white border-brand-forest'
                    : 'bg-brand-canvas text-brand-forest border-brand-border hover:bg-brand-mint/40'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {reqs.error ? (
            <ErrorState error={reqs.error} onRetry={reqs.reload} />
          ) : !reqs.data ? (
            <div className="space-y-3">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : queueItems.length ? (
            <ul className="space-y-3">
              {queueItems.slice(0, 6).map((r) => {
                const assignable = ['Submitted', 'Assigned'].includes(r.status);
                return (
                  <li key={r.id} className="rounded-xl border border-brand-border bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-brand-forest">{r.category}</span>
                          <PriorityBadge priority={r.priority} />
                        </div>
                        <p className="text-sm text-brand-muted mt-0.5">{r.description}</p>
                        <p className="text-xs text-brand-muted mt-1">
                          Elderly: <b className="text-brand-forest">{r.elderly_name || '—'}</b>
                          {r.caregiver_name && <> · Assigned to <b className="text-brand-forest">{r.caregiver_name}</b></>}
                          {' · '}{timeAgo(r.created_at)}
                        </p>
                      </div>
                      <Badge>{r.status}</Badge>
                    </div>

                    {assignable && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-brand-border/60">
                        <select
                          className="input flex-1 min-h-[44px] py-2 text-sm"
                          value={assignPick[r.id] || ''}
                          onChange={(e) => setAssignPick((p) => ({ ...p, [r.id]: e.target.value }))}
                          aria-label={`Select caregiver for ${r.category} request`}
                        >
                          <option value="">
                            {r.caregiver_name ? 'Reassign caregiver…' : 'Select approved caregiver…'}
                          </option>
                          {caregiverWorkload.map((cg) => (
                            <option key={cg.id} value={cg.id}>
                              {cg.name} — {cg.availability} ({cg.activeTasks} active task{cg.activeTasks === 1 ? '' : 's'})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busyId === r.id || !assignPick[r.id]}
                          onClick={() => assignRequest(r.id)}
                          className="btn-primary btn-small shrink-0"
                        >
                          {busyId === r.id ? 'Assigning…' : r.caregiver_name ? 'Reassign' : 'Assign'}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState
              compact
              icon="checkCircle"
              title="Queue is clear"
              description="No assistance requests match this filter right now."
            />
          )}
        </SectionCard>

        {/* Caregiver Workload */}
        <SectionCard
          title="Caregiver Workload"
          subtitle="Active tasks & availability"
          icon="users"
          action={<TextActionLink onClick={() => go('tasks')}>Tasks</TextActionLink>}
        >
          {caregivers.error || tasks.error ? (
            <ErrorState error={caregivers.error || tasks.error} onRetry={refreshAll} />
          ) : !caregivers.data || !tasks.data ? (
            <div className="space-y-3">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : caregiverWorkload.length ? (
            <ul className="space-y-3">
              {caregiverWorkload.map((cg) => {
                const maxLoad = Math.max(4, ...caregiverWorkload.map((x) => x.activeTasks));
                const loadPct = Math.min(100, (cg.activeTasks / maxLoad) * 100);
                return (
                  <li key={cg.id} className="rounded-xl border border-brand-border/80 bg-brand-canvas/35 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar name={cg.name} src={cg.user?.avatar_url} alt="" className="h-9 w-9 rounded-full bg-brand-mint text-brand-forest text-xs" />
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-brand-forest truncate">{cg.name}</p>
                          <p className="text-xs text-brand-muted truncate">{cg.specialization || 'General Care'}</p>
                        </div>
                      </div>
                      <Badge>{cg.availability}</Badge>
                    </div>
                    <div className="mt-2.5 flex items-center gap-2.5">
                      <div className="flex-1 h-2 bg-white border border-brand-border/60 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${cg.activeTasks >= 4 ? 'bg-accent' : 'bg-primary'}`}
                          style={{ width: `${cg.activeTasks ? Math.max(8, loadPct) : 0}%` }}
                        />
                      </div>
                      <span className="text-xs font-extrabold tabular-nums text-brand-forest whitespace-nowrap">
                        {cg.activeTasks} active · {cg.completedTasks} done
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState
              compact
              icon="users"
              title="No approved caregivers"
              description="Ask an administrator to approve caregiver accounts in User Management so tasks can be assigned."
            />
          )}
        </SectionCard>
      </div>

      {/* Appointment reminders (read-only; management lives on the Appointments page) */}
      <SectionCard
        title="Upcoming Appointments"
        subtitle="Operational reminder of the next doctor visits"
        icon="calendar"
        action={<TextActionLink onClick={() => go('appointments')}>All appointments</TextActionLink>}
      >
        {appts.error ? (
          <ErrorState error={appts.error} onRetry={appts.reload} />
        ) : !appts.data ? (
          <Skeleton className="h-24" />
        ) : (
          <AppointmentReminders appointments={appts.data.appointments || []} showElderly limit={4} showHistory={false} />
        )}
      </SectionCard>

      {/* Operational Charts */}
      <div className="grid lg:grid-cols-3 gap-6">
        <SectionCard title="Requests by Status" subtitle="Lifecycle distribution" icon="chart">
          {allReqs.length ? (
            <HBarChart data={requestsByStatus} unit="requests" />
          ) : (
            <EmptyState compact icon="chart" title="No request data yet" />
          )}
        </SectionCard>

        <SectionCard title="Requests by Priority" subtitle="Urgency breakdown" icon="alert">
          {allReqs.length ? (
            <DonutChart segments={requestsByPriority} totalLabel="requests" />
          ) : (
            <EmptyState compact icon="alert" title="No priority data yet" />
          )}
        </SectionCard>

        <SectionCard title="Tasks by Status" subtitle="Caregiver execution" icon="tasks">
          {allTasks.length ? (
            <HBarChart data={tasksByStatus} unit="tasks" barColor="bg-brand-forest" />
          ) : (
            <EmptyState compact icon="tasks" title="No task data yet" />
          )}
        </SectionCard>
      </div>

      {/* Recent Request Activity + Transport Overview */}
      <div className="grid lg:grid-cols-2 gap-6">
        <SectionCard
          title="Recent Request Activity"
          subtitle="Latest submitted and updated assistance requests"
          icon="activity"
          action={<TextActionLink onClick={() => go('requests')}>View all</TextActionLink>}
        >
          {recentActivity.length ? (
            <ul className="divide-y divide-brand-border/60">
              {recentActivity.map((r) => (
                <li key={r.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-brand-forest">{r.category}</span>
                      <PriorityBadge priority={r.priority} />
                    </div>
                    <p className="text-xs text-brand-muted truncate mt-0.5">
                      {r.elderly_name || 'Elderly'} · {r.description}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <Badge>{r.status}</Badge>
                    <span className="block text-[11px] text-brand-muted mt-1">{timeAgo(r.updated_at || r.created_at)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon="requests" title="No requests recorded yet" />
          )}
        </SectionCard>

        <SectionCard
          title="Active Transport Trips"
          subtitle={`${openTrips.length} trip${openTrips.length === 1 ? '' : 's'} needing dispatch or tracking`}
          icon="car"
          action={<TextActionLink onClick={() => go('transport')}>Manage trips</TextActionLink>}
        >
          {openTrips.length ? (
            <ul className="divide-y divide-brand-border/60">
              {openTrips.slice(0, 5).map((tr) => (
                <li key={tr.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-brand-forest truncate">{tr.destination}</p>
                    <p className="text-xs text-brand-muted truncate">
                      {tr.elderly_name} · {fmtShortDate(tr.travel_date)} at {fmtTime12(tr.travel_time)}
                      {tr.caregiver_name ? ` · Caregiver: ${tr.caregiver_name}` : ''}
                      {tr.assigned_provider ? ` · ${tr.assigned_provider}` : ''}
                    </p>
                  </div>
                  <Badge>{tr.status}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon="car" title="No active transport trips" description="New transport requests will appear here for scheduling." />
          )}
        </SectionCard>
      </div>
    </div>
  );
}

export default CoordinatorDashboard;
