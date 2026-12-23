import React, { useMemo, useState } from 'react';
import { patch, post } from '../api.js';
import {
  Badge,
  ConfirmDialog,
  ErrorState,
  Field,
  Modal,
  Skeleton,
  SkeletonRows,
  fmtDateTime,
  timeAgo,
  useData,
  useToast,
} from '../ui.jsx';
import { Icon } from './Icons.jsx';
import {
  ColumnChart,
  EmptyState,
  GreetingBanner,
  HBarChart,
  KpiCard,
  PriorityBadge,
  SectionCard,
  isEmergencyActive,
} from './DashboardShared.jsx';

const CATEGORIES = ['SOS', 'Medical', 'Fall', 'Safety', 'Distress', 'Other'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const STATUS_FILTER_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'active', label: 'All active' },
  { value: 'New', label: 'New' },
  { value: 'Acknowledged', label: 'Acknowledged' },
  { value: 'Assigned', label: 'Assigned' },
  { value: 'Responding', label: 'Responding' },
  { value: 'Resolved', label: 'Resolved' },
  { value: 'Closed', label: 'Closed' },
  { value: 'Cancelled', label: 'Cancelled' },
];

function EmergencySafetyNotice() {
  return (
    <div
      role="note"
      className="rounded-2xl border border-red-300 bg-red-50 p-4 flex items-start gap-3"
    >
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-danger text-white">
        <Icon name="siren" className="w-5 h-5" />
      </span>
      <div className="text-sm text-red-950 leading-snug">
        <b className="block font-extrabold">Important Emergency Safety Notice</b>
        CareConnect records your alert and notifies your linked family contacts, assigned caregiver, and care coordinators in-app (and by email if configured). <b>This system does not automatically dispatch local emergency services.</b> In a life-threatening emergency, call your local emergency number immediately.
      </div>
    </div>
  );
}

export function EmergencyCenter({ user, profiles = [] }) {
  const isStaff = user.role === 'coordinator' || user.role === 'admin';
  const isCaregiver = user.role === 'caregiver';
  const isAdmin = user.role === 'admin';

  const [tab, setTab] = useState(isStaff ? 'command' : 'alerts');
  const [statusFilter, setStatusFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [toastNode, toast] = useToast();

  // SOS reporting state (elderly/family)
  const [sosForm, setSosForm] = useState({
    elderly_id: '',
    category: 'SOS',
    priority: 'urgent',
    description: '',
    location_text: '',
    location_lat: null,
    location_lng: null,
    location_shared: false,
  });
  const [confirmSos, setConfirmSos] = useState(false);
  const [sosBusy, setSosBusy] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [lastSubmitted, setLastSubmitted] = useState(null);

  const qs = new URLSearchParams({
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(catFilter ? { category: catFilter } : {}),
    ...(q.trim() ? { q: q.trim() } : {}),
  }).toString();

  const alertsData = useData(`/api/emergency${qs ? `?${qs}` : ''}`);
  const contactsData = useData(!isStaff && !isCaregiver ? '/api/contacts' : null);
  const caregiversData = useData(isStaff ? '/api/caregivers' : null);
  const analyticsData = useData(isStaff ? '/api/emergency/analytics' : null);
  const rulesData = useData(isStaff ? '/api/emergency/escalation-rules' : null);

  const elderlyId = sosForm.elderly_id || profiles[0]?.id || '';
  const alerts = alertsData.data?.alerts || [];
  const activeAlerts = useMemo(() => alerts.filter((a) => isEmergencyActive(a.status)), [alerts]);
  const unackCount = useMemo(() => alerts.filter((a) => ['New', 'Active'].includes(a.status) && !a.acknowledged_at).length, [alerts]);
  const contacts = (contactsData.data?.contacts || [])
    .filter((c) => c.is_emergency_contact === 'true' || !contactsData.data?.contacts?.some((x) => x.is_emergency_contact === 'true'))
    .sort((a, b) => Number(a.priority || 99) - Number(b.priority || 99));

  function reloadAll() {
    alertsData.reload();
    if (isStaff) {
      analyticsData.reload();
      rulesData.reload();
    }
  }

  function requestLocation() {
    if (!navigator.geolocation) {
      toast('Geolocation is not supported by this browser.', 'error');
      return;
    }
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSosForm((f) => ({
          ...f,
          location_shared: true,
          location_lat: pos.coords.latitude.toFixed(6),
          location_lng: pos.coords.longitude.toFixed(6),
          location_text: f.location_text || `GPS (${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)})`,
        }));
        setLocBusy(false);
        toast('Location attached to your alert.');
      },
      () => {
        setLocBusy(false);
        toast('Location permission denied or unavailable. You can still send SOS without GPS.', 'error');
      },
      { timeout: 10000 }
    );
  }

  async function submitSos() {
    if (!elderlyId) {
      setConfirmSos(false);
      toast('No elderly profile linked to this account.', 'error');
      return;
    }
    setSosBusy(true);
    try {
      const res = await post('/api/emergency', {
        elderly_id: elderlyId,
        category: sosForm.category,
        alert_type: sosForm.category,
        priority: sosForm.priority,
        description: sosForm.description.trim() || `${sosForm.category} emergency assistance requested.`,
        location_text: sosForm.location_text.trim(),
        location_lat: sosForm.location_lat,
        location_lng: sosForm.location_lng,
        location_shared: sosForm.location_shared,
      });
      setConfirmSos(false);
      setLastSubmitted(res);
      setSosForm((f) => ({ ...f, description: '', location_shared: false, location_lat: null, location_lng: null }));
      toast(`Emergency SOS recorded (${res.alert.reference_code}).`);
      reloadAll();
    } catch (e) {
      setConfirmSos(false);
      toast(e.message, 'error');
    } finally {
      setSosBusy(false);
    }
  }

  async function runEscalations() {
    try {
      const res = await post('/api/emergency/escalations/run');
      toast(res.message);
      reloadAll();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  const ea = analyticsData.data?.analytics;

  return (
    <div className="space-y-6">
      {toastNode}

      <GreetingBanner
        role={user.role}
        large={user.role === 'elderly'}
        title={isStaff ? 'Emergency Command Center' : isCaregiver ? 'Assigned Emergency Responses' : 'Emergency SOS & Safety Center'}
        subtitle={
          isStaff
            ? 'Triage active emergencies, dispatch caregivers, monitor escalation rules, and track real response times.'
            : isCaregiver
            ? 'Respond to emergencies assigned directly to you. Accept or decline with a reason, update arrival, and record response notes.'
            : 'Press the SOS button if you need urgent help. Your care team and family contacts will be notified in priority order.'
        }
        actions={
          isStaff ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn bg-white text-brand-forest hover:bg-brand-mint min-h-[44px] px-4 text-sm font-bold" onClick={runEscalations}>
                <Icon name="alert" className="w-4 h-4" /> Check Escalations
              </button>
              <button type="button" className="btn border border-white/25 bg-white/10 hover:bg-white/20 text-white min-h-[44px] px-4 text-sm font-bold" onClick={reloadAll}>
                <Icon name="refresh" className="w-4 h-4" /> Refresh
              </button>
            </div>
          ) : null
        }
      />

      <EmergencySafetyNotice />

      {/* Staff tabs */}
      {isStaff && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Emergency center sections">
          {[
            { id: 'command', label: `Command Center (${activeAlerts.length} active)` },
            { id: 'analytics', label: 'Emergency Analytics' },
            { id: 'rules', label: 'Escalation Rules' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-xl px-4 py-2.5 text-sm font-bold border transition-colors ${
                tab === t.id
                  ? 'bg-brand-forest text-white border-brand-forest'
                  : 'bg-white text-brand-forest border-brand-border hover:bg-brand-mint/40'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Elderly / Family SOS Panel */}
      {(user.role === 'elderly' || user.role === 'family') && (
        <div className="grid lg:grid-cols-3 gap-6">
          <SectionCard
            title="Send Emergency SOS"
            subtitle="Choose a category and press the red SOS button"
            icon="siren"
            className="lg:col-span-2 border-red-200"
          >
            <div className="space-y-4">
              {profiles.length > 1 && (
                <Field
                  label="Elderly person"
                  options={profiles.map((p) => ({ value: p.id, label: p.name || p.id }))}
                  value={elderlyId}
                  onChange={(e) => setSosForm((f) => ({ ...f, elderly_id: e.target.value }))}
                />
              )}
              <div className="grid sm:grid-cols-2 gap-4">
                <Field
                  label="Emergency category"
                  options={CATEGORIES}
                  value={sosForm.category}
                  onChange={(e) => setSosForm((f) => ({ ...f, category: e.target.value }))}
                />
                <Field
                  label="Urgency"
                  options={[
                    { value: 'urgent', label: 'Urgent — immediate help needed' },
                    { value: 'high', label: 'High — prompt assistance' },
                    { value: 'normal', label: 'Normal — check-in requested' },
                  ]}
                  value={sosForm.priority}
                  onChange={(e) => setSosForm((f) => ({ ...f, priority: e.target.value }))}
                />
              </div>
              <Field
                label="What happened? (optional)"
                textarea
                placeholder="Example: I fell in the kitchen and need help getting up."
                value={sosForm.description}
                onChange={(e) => setSosForm((f) => ({ ...f, description: e.target.value }))}
              />

              {/* Optional location sharing */}
              <div className="rounded-xl border border-brand-border bg-brand-canvas/50 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <b className="text-brand-forest">Location sharing (optional)</b>
                    <p className="text-xs text-brand-muted">
                      {sosForm.location_shared
                        ? `GPS coordinates attached: ${sosForm.location_lat}, ${sosForm.location_lng}`
                        : 'Share your current location only with your permission.'}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="btn-light btn-small" disabled={locBusy} onClick={requestLocation}>
                      <Icon name="mapPin" className="w-4 h-4" />
                      {locBusy ? 'Locating…' : sosForm.location_shared ? 'Update GPS' : 'Share my location'}
                    </button>
                    {sosForm.location_shared && (
                      <button
                        type="button"
                        className="btn-light btn-small"
                        onClick={() => setSosForm((f) => ({ ...f, location_shared: false, location_lat: null, location_lng: null }))}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <input
                  className="input min-h-[44px] text-sm"
                  placeholder="Optional room / landmark note (e.g. Near front porch)"
                  value={sosForm.location_text}
                  onChange={(e) => setSosForm((f) => ({ ...f, location_text: e.target.value }))}
                />
              </div>

              <button
                type="button"
                onClick={() => setConfirmSos(true)}
                className="w-full rounded-3xl bg-danger hover:bg-[#9c2d2d] text-white font-black text-2xl sm:text-3xl shadow-lg transition-colors flex items-center justify-center gap-3"
                style={{ minHeight: 96 }}
              >
                <Icon name="siren" className="w-9 h-9" strokeWidth="2.3" />
                <span>Press Emergency SOS</span>
              </button>

              {lastSubmitted && (
                <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 space-y-2" role="status">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <b className="text-emerald-950 text-base">Alert Recorded Successfully</b>
                    <span className="font-mono text-sm font-extrabold text-brand-forest bg-white border border-emerald-200 px-3 py-1 rounded-lg">
                      {lastSubmitted.alert.reference_code}
                    </span>
                  </div>
                  <p className="text-sm text-emerald-900">
                    In-app notifications delivered: <b>{lastSubmitted.delivery_summary?.in_app_delivered ?? 0}</b>
                    {' · '}
                    Email status:{' '}
                    <b>
                      {lastSubmitted.delivery_summary?.email_service?.configured
                        ? `${lastSubmitted.delivery_summary?.email_accepted_by_provider ?? 0} accepted by provider${lastSubmitted.delivery_summary?.email_failed ? `, ${lastSubmitted.delivery_summary.email_failed} failed` : ''}`
                        : 'Email provider not configured (in-app alerts active)'}
                    </b>
                  </p>
                </div>
              )}
            </div>
          </SectionCard>

          {/* Emergency Contacts Sidebar */}
          <SectionCard title="Emergency Contacts" subtitle="Notified in priority order" icon="phone">
            {contacts.length ? (
              <ul className="space-y-3">
                {contacts.map((c) => (
                  <li key={c.id} className="rounded-xl border border-brand-border bg-brand-canvas/40 p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-brand-forest truncate">{c.priority}. {c.name}</p>
                      <p className="text-xs text-brand-muted">{c.relationship} · {c.phone}</p>
                    </div>
                    {c.phone && (
                      <a
                        href={`tel:${c.phone}`}
                        aria-label={`Call ${c.name}`}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-white hover:bg-brand-teal-dark"
                      >
                        <Icon name="phone" className="w-5 h-5" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact icon="phone" title="No emergency contacts added" description="Add trusted family contacts from Profile & Contacts." />
            )}
          </SectionCard>
        </div>
      )}

      {/* Command Center / Alerts List */}
      {(!isStaff || tab === 'command') && (
        <div className="space-y-5">
          {isStaff && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard icon="siren" label="Active Emergencies" value={activeAlerts.length} tone="neutral" alertWhenPositive subtext="Open alerts right now" />
              <KpiCard icon="alert" label="Unacknowledged" value={unackCount} tone={unackCount > 0 ? 'danger' : 'emerald'} subtext="Waiting staff acknowledgement" />
              <KpiCard icon="clock" label="Avg Acknowledgement" value={ea?.avg_acknowledgement_minutes !== null && ea?.avg_acknowledgement_minutes !== undefined ? `${ea.avg_acknowledgement_minutes}m` : 'N/A'} tone="blue" subtext={ea?.avg_acknowledgement_sample_size ? `${ea.avg_acknowledgement_sample_size} measured` : 'No data yet'} />
              <KpiCard icon="checkCircle" label="Resolved / Closed" value={ea ? ea.resolved : '—'} tone="emerald" subtext={ea ? `${ea.total} total recorded` : ''} />
            </div>
          )}

          {/* Filters */}
          <section className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto] items-end" aria-label="Filter emergencies">
            <label className="block">
              <span className="label">Search</span>
              <input className="input min-h-[44px]" type="search" placeholder="Reference, name, or description" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <Field label="Status" options={STATUS_FILTER_OPTIONS} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} />
            <Field label="Category" options={[{ value: '', label: 'All categories' }, ...CATEGORIES.map((c) => ({ value: c, label: c }))]} value={catFilter} onChange={(e) => setCatFilter(e.target.value)} />
            <button type="button" className="btn-light btn-small" disabled={!q && !statusFilter && !catFilter} onClick={() => { setQ(''); setStatusFilter(''); setCatFilter(''); }}>
              Clear
            </button>
          </section>

          <SectionCard
            title={isStaff ? 'Emergency Queue & History' : 'Emergency History'}
            subtitle={`${alerts.length} alert${alerts.length === 1 ? '' : 's'} shown`}
            icon="siren"
          >
            {alertsData.error ? (
              <ErrorState error={alertsData.error} onRetry={alertsData.reload} />
            ) : !alertsData.data ? (
              <SkeletonRows rows={4} />
            ) : !alerts.length ? (
              <EmptyState icon="checkCircle" title="No emergency alerts found" description={isCaregiver ? 'Emergencies assigned to you will appear here.' : 'No emergency alerts match your current filters.'} />
            ) : (
              <div className="space-y-3">
                {alerts.map((a) => (
                  <article
                    key={a.id}
                    className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
                      isEmergencyActive(a.status)
                        ? 'border-red-300 bg-red-50/40'
                        : 'border-brand-border bg-white'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-brand-forest text-white">
                            {a.reference_code}
                          </span>
                          <b className="text-base sm:text-lg text-brand-forest">{a.category} — {a.elderly_name || 'Elderly'}</b>
                          <PriorityBadge priority={a.priority} />
                          <Badge>{a.status}</Badge>
                          {a.escalated && (
                            <span className="badge bg-red-600 text-white text-xs py-0.5 px-2.5">Escalated L{a.escalation_level}</span>
                          )}
                        </div>
                        <p className="text-sm text-brand-forest">{a.description}</p>
                        <p className="text-xs text-brand-muted">
                          Reported {fmtDateTime(a.created_at)} ({timeAgo(a.created_at)})
                          {a.reported_by_name && <> · By <b>{a.reported_by_name}</b></>}
                          {a.assigned_caregiver_name && <> · Assigned to <b>{a.assigned_caregiver_name}</b></>}
                          {a.response_time_minutes !== null && <> · Ack: <b>{a.response_time_minutes} min</b></>}
                          {a.location_shared && a.location_text && <> · Loc: <b>{a.location_text}</b></>}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn-light btn-small shrink-0"
                        onClick={() => setSelectedId(a.id)}
                      >
                        View details
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* Analytics Tab (Staff only) */}
      {isStaff && tab === 'analytics' && (
        <div className="space-y-6">
          {analyticsData.error ? (
            <ErrorState error={analyticsData.error} onRetry={analyticsData.reload} />
          ) : !ea ? (
            <Skeleton className="h-64" />
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard icon="siren" label="Total Emergencies" value={ea.total} tone="neutral" />
                <KpiCard icon="alert" label="Active Now" value={ea.active} tone="neutral" alertWhenPositive subtext={`${ea.unacknowledged} unacknowledged`} />
                <KpiCard icon="clock" label="Avg Ack Time" value={ea.avg_acknowledgement_minutes !== null ? `${ea.avg_acknowledgement_minutes} min` : 'Unavailable'} subtext={ea.notes.acknowledgement_metric} tone="blue" />
                <KpiCard icon="checkCircle" label="Avg Resolution Time" value={ea.avg_resolution_minutes !== null ? `${ea.avg_resolution_minutes} min` : 'Unavailable'} subtext={ea.notes.resolution_metric} tone="emerald" />
              </div>

              <div className="grid lg:grid-cols-2 gap-6">
                <SectionCard title="Emergencies by Category" subtitle="Measured distribution across all alerts" icon="chart">
                  {ea.by_category.length ? (
                    <HBarChart unit="alerts" data={ea.by_category.map((x) => ({ label: x.category, value: x.count, color: 'bg-danger' }))} />
                  ) : (
                    <EmptyState compact icon="siren" title="No emergency data yet" />
                  )}
                </SectionCard>

                <SectionCard title="Monthly Emergency Trends" subtitle="Last 6 months (UTC)" icon="activity">
                  <ColumnChart
                    unit="alerts"
                    data={ea.monthly_trends.map((m) => ({ date: `${m.month}-01`, count: m.count }))}
                    summaryText={`${ea.monthly_trends.reduce((s, x) => s + x.count, 0)} emergencies in the last 6 months`}
                  />
                </SectionCard>
              </div>
              <p className="text-xs text-brand-muted">{ea.notes.emergency_services_notice}</p>
            </>
          )}
        </div>
      )}

      {/* Escalation Rules Tab (Staff only) */}
      {isStaff && tab === 'rules' && (
        <EscalationRulesPanel
          rules={rulesData.data?.rules || []}
          error={rulesData.error}
          isAdmin={isAdmin}
          reload={rulesData.reload}
          toast={toast}
        />
      )}

      {/* SOS Confirmation Modal */}
      {confirmSos && (
        <ConfirmDialog
          title="Confirm Emergency SOS?"
          confirmLabel="Send SOS Now"
          danger
          busy={sosBusy}
          onCancel={() => setConfirmSos(false)}
          onConfirm={submitSos}
          message={
            <div className="space-y-3 text-base">
              <p>
                Send a <b>{sosForm.category}</b> emergency alert ({sosForm.priority} priority) now?
              </p>
              <p className="text-sm text-brand-muted">
                Your emergency contacts, assigned caregiver, and care coordinators will be notified.
                {sosForm.location_shared ? ' Your GPS location will be included.' : ''}
              </p>
              <p className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-xl p-3">
                This alert does not automatically contact emergency services.
              </p>
            </div>
          }
        />
      )}

      {/* Detail / Command Modal */}
      {selectedId && (
        <EmergencyDetailModal
          id={selectedId}
          user={user}
          caregivers={caregiversData.data?.caregivers || []}
          onClose={() => setSelectedId(null)}
          onChanged={() => { reloadAll(); }}
          toast={toast}
        />
      )}
    </div>
  );
}

function EmergencyDetailModal({ id, user, caregivers = [], onClose, onChanged, toast }) {
  const detail = useData(`/api/emergency/${id}`);
  const isStaff = user.role === 'coordinator' || user.role === 'admin';
  const isCaregiver = user.role === 'caregiver';
  const [cgPick, setCgPick] = useState('');
  const [note, setNote] = useState('');
  const [declineReason, setDeclineReason] = useState('');
  const [outcome, setOutcome] = useState('Help reached and situation is safe.');
  const [busy, setBusy] = useState(false);

  const a = detail.data?.alert;

  async function act(fn, msg) {
    setBusy(true);
    try {
      await fn();
      toast(msg);
      detail.reload();
      onChanged();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal wide title={a ? `Emergency ${a.reference_code}` : 'Emergency Details'} onClose={onClose}>
      {detail.error ? (
        <ErrorState error={detail.error} onRetry={detail.reload} />
      ) : !a ? (
        <SkeletonRows rows={5} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-xl text-brand-forest">{a.category} — {a.elderly_name || 'Elderly'}</b>
            <PriorityBadge priority={a.priority} />
            <Badge>{a.status}</Badge>
            {a.escalated && <span className="badge bg-red-600 text-white">Escalated L{a.escalation_level}</span>}
          </div>

          <div className="rounded-xl bg-brand-canvas border border-brand-border p-4 space-y-2 text-sm">
            <p className="text-base text-brand-forest">{a.description}</p>
            <div className="grid sm:grid-cols-2 gap-2 pt-2 border-t border-brand-border/70 text-brand-muted">
              <div>Reported by: <b className="text-brand-forest">{a.reported_by_name || '—'}</b></div>
              <div>Submitted: <b className="text-brand-forest">{fmtDateTime(a.created_at)}</b></div>
              <div>Address: <b className="text-brand-forest">{a.address || '—'}</b></div>
              <div>Blood group: <b className="text-brand-forest">{a.blood_group || '—'}</b></div>
              <div>Assigned caregiver: <b className="text-brand-forest">{a.assigned_caregiver_name || 'Unassigned'}</b></div>
              <div>Response time: <b className="text-brand-forest">{a.response_time_minutes !== null ? `${a.response_time_minutes} min` : 'Not acknowledged yet'}</b></div>
              {a.location_shared && (
                <div className="sm:col-span-2">
                  Shared location: <b className="text-brand-forest">{a.location_text || `${a.location_lat}, ${a.location_lng}`}</b>
                  {a.location_lat && a.location_lng && <span className="ml-2 text-xs">({a.location_lat}, {a.location_lng})</span>}
                </div>
              )}
              {a.emergency_notes && <div className="sm:col-span-2">Medical/emergency notes: <b className="text-brand-forest">{a.emergency_notes}</b></div>}
            </div>
          </div>

          {/* Staff Coordinator Actions */}
          {isStaff && (
            <section className="rounded-xl border border-brand-border p-4 space-y-4">
              <h3 className="font-extrabold text-brand-forest">Coordinator Actions</h3>
              {isEmergencyActive(a.status) && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {['New', 'Active'].includes(a.status) && (
                      <button type="button" className="btn-accent btn-small" disabled={busy} onClick={() => act(() => patch(`/api/emergency/${a.id}/acknowledge`, {}), 'Emergency acknowledged.')}>
                        Acknowledge
                      </button>
                    )}
                    {a.status !== 'Responding' && (
                      <button type="button" className="btn-light btn-small" disabled={busy} onClick={() => act(() => patch(`/api/emergency/${a.id}/status`, { status: 'Responding' }), 'Marked as Responding.')}>
                        Mark Responding
                      </button>
                    )}
                    <button type="button" className="btn-danger btn-small" disabled={busy} onClick={() => act(() => patch(`/api/emergency/${a.id}/escalate`, { reason: note || 'Escalated from Command Center.' }), 'Emergency escalated.')}>
                      Escalate
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <select className="input min-h-[44px] flex-1 text-sm" value={cgPick} onChange={(e) => setCgPick(e.target.value)}>
                      <option value="">{a.assigned_caregiver_id ? 'Reassign approved caregiver…' : 'Assign approved caregiver…'}</option>
                      {caregivers.filter((c) => c.status === 'approved').map((c) => (
                        <option key={c.id} value={c.id}>{c.name} ({c.availability})</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn-primary btn-small shrink-0"
                      disabled={busy || !cgPick}
                      onClick={() => act(() => post(`/api/emergency/${a.id}/assign`, { caregiver_id: cgPick }), 'Caregiver assigned.')}
                    >
                      {a.assigned_caregiver_id ? 'Reassign' : 'Assign'}
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-brand-border/60">
                    <input className="input min-h-[44px] flex-1 text-sm" placeholder="Resolution summary / outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
                    <button
                      type="button"
                      className="btn-primary btn-small shrink-0"
                      disabled={busy}
                      onClick={() => act(() => patch(`/api/emergency/${a.id}/resolve`, { outcome, resolution_summary: outcome }), 'Emergency resolved.')}
                    >
                      Resolve Alert
                    </button>
                  </div>
                </>
              )}

              {a.status === 'Resolved' && (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input className="input min-h-[44px] flex-1 text-sm" placeholder="Final closure summary" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
                  <button
                    type="button"
                    className="btn-primary btn-small shrink-0"
                    disabled={busy}
                    onClick={() => act(() => patch(`/api/emergency/${a.id}/close`, { resolution_summary: outcome }), 'Emergency closed.')}
                  >
                    Close Case
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Caregiver Actions */}
          {isCaregiver && isEmergencyActive(a.status) && (
            <section className="rounded-xl border border-brand-border p-4 space-y-3">
              <h3 className="font-extrabold text-brand-forest">Caregiver Response Actions</h3>
              {a.status === 'Assigned' && (
                <div className="space-y-2">
                  <button type="button" className="btn-primary btn-small" disabled={busy} onClick={() => act(() => patch(`/api/emergency/${a.id}/assignment-response`, { decision: 'accept' }), 'Assignment accepted — marked Responding.')}>
                    Accept &amp; Respond
                  </button>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input className="input min-h-[44px] flex-1 text-sm" placeholder="Reason required to decline assignment" value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} />
                    <button type="button" className="btn-danger btn-small shrink-0" disabled={busy || !declineReason.trim()} onClick={() => act(() => patch(`/api/emergency/${a.id}/assignment-response`, { decision: 'decline', reason: declineReason }), 'Assignment declined. Coordinator notified.')}>
                      Decline
                    </button>
                  </div>
                </div>
              )}
              {a.status === 'Responding' && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-accent btn-small" disabled={busy} onClick={() => act(() => patch(`/api/emergency/${a.id}/status`, { arrived: true }), 'Arrival time recorded.')}>
                    Mark Arrived
                  </button>
                  <button type="button" className="btn-primary btn-small" disabled={busy} onClick={() => act(() => patch(`/api/emergency/${a.id}/resolve`, { outcome: note || 'Caregiver responded and situation is safe.' }), 'Emergency resolved.')}>
                    Complete &amp; Resolve
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Add response note */}
          {(isStaff || isCaregiver) && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input className="input min-h-[44px] flex-1 text-sm" placeholder="Add a response action note to the timeline…" value={note} onChange={(e) => setNote(e.target.value)} />
              <button
                type="button"
                className="btn-light btn-small shrink-0"
                disabled={busy || !note.trim()}
                onClick={() => act(async () => { await post(`/api/emergency/${a.id}/notes`, { message: note }); setNote(''); }, 'Response note added.')}
              >
                Add Note
              </button>
            </div>
          )}

          {/* Delivery tracking */}
          {!!a.deliveries?.length && (
            <section className="rounded-xl bg-red-50/70 border border-red-200 p-4 space-y-1.5">
              <h4 className="text-sm font-extrabold text-red-950">Emergency Contact Notification Status</h4>
              {a.deliveries.map((d) => (
                <div key={d.id} className="text-sm text-red-900 flex flex-wrap justify-between gap-2">
                  <span>{d.priority}. {d.contact_name} ({d.phone})</span>
                  <span className="font-semibold">{d.delivery_status}</span>
                </div>
              ))}
            </section>
          )}

          {/* Chronological Timeline */}
          <section>
            <h3 className="font-extrabold text-brand-forest mb-2">Response Timeline</h3>
            {(detail.data?.events || []).length ? (
              <ol className="space-y-2.5 border-l-2 border-brand-border pl-4">
                {detail.data.events.map((e) => (
                  <li key={e.id} className="text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="text-brand-forest">{e.actor_name}</b>
                      <Badge>{e.event_type}</Badge>
                      <span className="text-xs text-brand-muted">{fmtDateTime(e.created_at)}</span>
                    </div>
                    <p className="text-brand-muted mt-0.5">{e.message}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-brand-muted">No timeline events recorded.</p>
            )}
          </section>

          {/* Assignment History */}
          {!!(detail.data?.assignments || []).length && (
            <section>
              <h3 className="font-extrabold text-brand-forest mb-2">Assignment History</h3>
              <ul className="divide-y divide-brand-border/60 text-sm">
                {detail.data.assignments.map((asg) => (
                  <li key={asg.id} className="py-2 flex flex-wrap justify-between gap-2">
                    <div>
                      <b>{asg.caregiver_name || 'Caregiver'}</b>
                      {asg.decline_reason && <span className="text-red-800 ml-2">— Declined: {asg.decline_reason}</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge>{asg.status}</Badge>
                      <span className="text-xs text-brand-muted">{fmtDateTime(asg.created_at)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

function EscalationRulesPanel({ rules, error, isAdmin, reload, toast }) {
  const [form, setForm] = useState({ name: '', priority: 'urgent', unacknowledged_minutes: '10', escalate_to_role: 'coordinator' });
  const [busy, setBusy] = useState(false);

  async function addRule(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await post('/api/emergency/escalation-rules', form);
      setForm({ name: '', priority: 'urgent', unacknowledged_minutes: '10', escalate_to_role: 'coordinator' });
      toast('Escalation rule created.');
      reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleRule(rule) {
    try {
      await patch(`/api/emergency/escalation-rules/${rule.id}`, { is_active: rule.is_active !== 'true' });
      toast('Escalation rule updated.');
      reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      <SectionCard title="Configured Escalation Rules" subtitle="Unacknowledged alerts exceeding these thresholds generate escalation alerts when checked" icon="alert">
        {error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : rules.length ? (
          <div className="space-y-3">
            {rules.map((r) => (
              <div key={r.id} className="rounded-xl border border-brand-border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <b className="text-brand-forest">{r.name}</b>
                    <Badge>{r.is_active === 'true' ? 'active' : 'inactive'}</Badge>
                  </div>
                  <p className="text-sm text-brand-muted mt-0.5">
                    Priority: <b className="capitalize">{r.priority}</b> · Category: <b>{r.category}</b> · After <b>{r.unacknowledged_minutes} min</b> → Notify <b className="capitalize">{r.escalate_to_role}</b>
                  </p>
                </div>
                {isAdmin && (
                  <button type="button" className="btn-light btn-small shrink-0" onClick={() => toggleRule(r)}>
                    {r.is_active === 'true' ? 'Disable' : 'Enable'}
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <EmptyState compact icon="alert" title="No escalation rules configured" />
        )}
      </SectionCard>

      {isAdmin && (
        <SectionCard title="Add Escalation Rule" subtitle="Administrator only" icon="plus">
          <form className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end" onSubmit={addRule}>
            <Field label="Rule name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Fall alert 3 min escalation" />
            <Field label="Priority" options={['all', ...PRIORITIES]} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} />
            <Field label="Minutes unacknowledged" type="number" min="1" max="1440" value={form.unacknowledged_minutes} onChange={(e) => setForm({ ...form, unacknowledged_minutes: e.target.value })} />
            <Field label="Escalate to" options={['coordinator', 'admin']} value={form.escalate_to_role} onChange={(e) => setForm({ ...form, escalate_to_role: e.target.value })} />
            <div className="sm:col-span-2 lg:col-span-4">
              <button type="submit" className="btn-primary btn-small" disabled={busy}>{busy ? 'Saving…' : 'Create Rule'}</button>
            </div>
          </form>
        </SectionCard>
      )}
    </div>
  );
}

export default EmergencyCenter;
