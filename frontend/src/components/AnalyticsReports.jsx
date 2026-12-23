import React, { useState } from 'react';
import { Field, ErrorState, Skeleton, SkeletonRows, fmtDateTime, useData, useToast } from '../ui.jsx';
import { Icon } from './Icons.jsx';
import {
  DonutChart,
  EmptyState,
  GreetingBanner,
  HBarChart,
  KpiCard,
  LineTrendChart,
  SectionCard,
} from './DashboardShared.jsx';

const REPORT_TYPES = [
  { value: 'care_operations', label: 'Care Operations Report' },
  { value: 'emergencies', label: 'Emergency History Report' },
  { value: 'complaints', label: 'Complaint Management Report (internal notes excluded)' },
  { value: 'caregiver_performance', label: 'Caregiver Performance Summary' },
  { value: 'monthly_summary', label: 'Monthly Operations Summary' },
];

const RANGE_OPTIONS = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom range' },
];

const ROLE_COLORS = {
  admin: '#18332f',
  coordinator: '#e6a229',
  caregiver: '#087f68',
  family: '#0284c7',
  elderly: '#5fa897',
};

export function AnalyticsReports({ user }) {
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState('overview'); // overview | quality | exports
  const [range, setRange] = useState('30d');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [exportType, setExportType] = useState('care_operations');
  const [exportBusy, setExportBusy] = useState('');
  const [toastNode, toast] = useToast();

  const qs = new URLSearchParams({
    range,
    ...(range === 'custom' && dateFrom ? { date_from: dateFrom } : {}),
    ...(range === 'custom' && dateTo ? { date_to: dateTo } : {}),
    ...(roleFilter ? { role: roleFilter } : {}),
    ...(categoryFilter ? { category: categoryFilter } : {}),
    ...(statusFilter ? { status: statusFilter } : {}),
  }).toString();

  const analytics = useData(`/api/reports/analytics?${qs}`);
  const history = useData('/api/reports/history?page_size=20');
  const a = analytics.data?.analytics;

  const allowedReports = isAdmin
    ? [{ value: 'users', label: 'User Accounts Directory (Admin only)' }, ...REPORT_TYPES]
    : REPORT_TYPES;

  async function downloadReport(format) {
    setExportBusy(format);
    try {
      const exportQs = new URLSearchParams({
        type: exportType,
        range,
        ...(range === 'custom' && dateFrom ? { date_from: dateFrom } : {}),
        ...(range === 'custom' && dateTo ? { date_to: dateTo } : {}),
        ...(roleFilter ? { role: roleFilter } : {}),
        ...(categoryFilter ? { category: categoryFilter } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      }).toString();
      const res = await fetch(`/api/reports/exports/${format}?${exportQs}`, {
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'CareConnect' },
      });
      if (!res.ok) {
        let msg = `Export failed (${res.status})`;
        try {
          const j = await res.json();
          if (j.error) msg = j.error;
        } catch {}
        throw new Error(msg);
      }
      const blob = await res.blob();
      const disp = res.headers.get('Content-Disposition') || '';
      const match = disp.match(/filename="([^"]+)"/);
      const fileName = match ? match[1] : `careconnect-${exportType}.${format}`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast(`Downloaded ${fileName}`);
      history.reload();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setExportBusy('');
    }
  }

  return (
    <div className="space-y-6">
      {toastNode}

      <GreetingBanner
        role={user.role}
        title={isAdmin ? 'Analytics & Executive Reporting' : 'Operational Analytics & Reports'}
        subtitle="Real-time metrics computed directly from database records. Export filtered PDF, Excel (.xlsx), and CSV reports with full audit logging."
      />

      {/* Filters bar */}
      <section className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end" aria-label="Analytics filters">
        <Field label="Date range" options={RANGE_OPTIONS} value={range} onChange={(e) => setRange(e.target.value)} />
        {range === 'custom' ? (
          <>
            <Field label="From" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            <Field label="To" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </>
        ) : (
          <>
            <Field
              label="Category"
              options={[{ value: '', label: 'All categories' }, ...(a?.available_categories || []).map((c) => ({ value: c, label: c }))]}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            />
            <Field
              label="Role filter"
              options={[{ value: '', label: 'All roles' }, ...['elderly', 'family', 'caregiver', 'coordinator', 'admin'].map((r) => ({ value: r, label: r[0].toUpperCase() + r.slice(1) }))]}
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            />
          </>
        )}
        <Field
          label="Status"
          options={[{ value: '', label: 'All statuses' }, ...['Submitted', 'Assigned', 'In Progress', 'Completed', 'Cancelled', 'Resolved', 'Closed'].map((s) => ({ value: s, label: s }))]}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        />
        <button
          type="button"
          className="btn-light btn-small"
          onClick={() => { setRange('30d'); setDateFrom(''); setDateTo(''); setRoleFilter(''); setCategoryFilter(''); setStatusFilter(''); }}
        >
          Reset Filters
        </button>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2" role="tablist">
        {[
          { id: 'overview', label: 'Overview & Trends' },
          { id: 'quality', label: 'Care Quality & Workload' },
          { id: 'exports', label: 'Export Center & History' },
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

      {analytics.error ? (
        <ErrorState error={analytics.error} onRetry={analytics.reload} />
      ) : !a ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-28" />)}</div>
          <Skeleton className="h-64" />
        </div>
      ) : (
        <>
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard icon="users" label="Registered Users" value={a.users.total} subtext={`${a.users.active} active · ${a.users.inactive} inactive`} tone="teal" />
                <KpiCard icon="requests" label="Care Requests" value={a.operations.requests_total} subtext={`${a.operations.tasks_completed} tasks completed · ${a.operations.tasks_overdue} overdue`} tone="blue" />
                <KpiCard icon="siren" label="Emergencies" value={a.emergencies.total_in_range} subtext={`${a.emergencies.active_now} active now · ${a.emergencies.unacknowledged_now} unack`} tone="neutral" alertWhenPositive={false} />
                <KpiCard icon="messageSquare" label="Complaints" value={a.complaints.total_in_range} subtext={`${a.complaints.open_now} open · ${a.complaints.resolved_in_range} resolved`} tone="amber" />
              </div>

              <div className="grid lg:grid-cols-3 gap-6">
                <SectionCard title="Users by Role" subtitle={`${a.users.elderly_profiles} elderly profiles · ${a.users.caregivers_registered} caregivers`} icon="users">
                  <DonutChart
                    totalLabel="users"
                    segments={['admin', 'coordinator', 'caregiver', 'family', 'elderly'].map((r) => ({
                      label: r[0].toUpperCase() + r.slice(1),
                      value: a.users.by_role[r] || 0,
                      color: ROLE_COLORS[r],
                    }))}
                  />
                </SectionCard>

                <SectionCard title="Requests by Status" subtitle={`${a.filters.date_from} → ${a.filters.date_to}`} icon="requests">
                  {a.operations.requests_total ? (
                    <HBarChart unit="requests" data={Object.entries(a.operations.requests_by_status).map(([k, v]) => ({ label: k, value: v }))} />
                  ) : (
                    <EmptyState compact icon="requests" title="No requests in this period" />
                  )}
                </SectionCard>

                <SectionCard title="Complaints by Status" subtitle={`${a.filters.date_from} → ${a.filters.date_to}`} icon="messageSquare">
                  {a.complaints.total_in_range ? (
                    <HBarChart unit="complaints" data={Object.entries(a.complaints.by_status).map(([k, v]) => ({ label: k, value: v, color: 'bg-accent' }))} />
                  ) : (
                    <EmptyState compact icon="messageSquare" title="No complaints in this period" />
                  )}
                </SectionCard>
              </div>

              <SectionCard title="Operational Trends" subtitle={`Daily activity (${a.filters.date_from} to ${a.filters.date_to})`} icon="activity">
                <LineTrendChart
                  title="Operational trend chart comparing care requests, emergencies, complaints, and registrations"
                  data={a.trends}
                  series={[
                    { key: 'requests', label: 'Care Requests', color: '#087f68' },
                    { key: 'emergencies', label: 'Emergencies', color: '#b93838' },
                    { key: 'complaints', label: 'Complaints', color: '#e6a229' },
                    { key: 'registrations', label: 'New Users', color: '#0284c7' },
                  ]}
                />
              </SectionCard>
            </div>
          )}

          {tab === 'quality' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <b>Operational Data Notice:</b> {a.care_quality.disclaimer}
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard icon="checkCircle" label="Request Completion Rate" value={a.care_quality.request_completion_rate !== null ? `${a.care_quality.request_completion_rate}%` : 'N/A'} subtext={`${a.operations.requests_total} requests`} tone="emerald" />
                <KpiCard icon="pill" label="Medication Log Ratio" value={a.care_quality.medication_adherence_rate !== null ? `${a.care_quality.medication_adherence_rate}%` : 'N/A'} subtext={`${a.care_quality.medication_taken_count} taken / ${a.care_quality.medication_skipped_count} skipped`} tone="blue" />
                <KpiCard icon="calendar" label="Appointment Completion" value={a.care_quality.appointment_completion_rate !== null ? `${a.care_quality.appointment_completion_rate}%` : 'N/A'} subtext={`${a.operations.appointments_total} appointments`} tone="teal" />
                <KpiCard icon="star" label="Avg Caregiver Rating" value={a.care_quality.average_caregiver_rating !== null ? `${a.care_quality.average_caregiver_rating} / 5` : 'N/A'} subtext={`${a.care_quality.feedback_count} review(s)`} tone="amber" />
              </div>

              <div className="grid lg:grid-cols-2 gap-6">
                <SectionCard title="Care Request Categories" subtitle="Volume by service type" icon="chart">
                  {a.operations.requests_by_category.length ? (
                    <HBarChart unit="requests" data={a.operations.requests_by_category.map((x) => ({ label: x.category, value: x.count }))} />
                  ) : (
                    <EmptyState compact icon="requests" title="No categorized requests in range" />
                  )}
                </SectionCard>

                <SectionCard title="Emergency Performance" subtitle="Measured response times" icon="siren">
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="rounded-xl border border-brand-border bg-brand-canvas p-4">
                      <div className="text-2xl font-extrabold text-brand-forest tabular-nums">
                        {a.emergencies.avg_acknowledgement_minutes !== null ? `${a.emergencies.avg_acknowledgement_minutes}m` : 'Unavailable'}
                      </div>
                      <div className="text-xs font-semibold text-brand-muted mt-1">Avg Acknowledgement</div>
                    </div>
                    <div className="rounded-xl border border-brand-border bg-brand-canvas p-4">
                      <div className="text-2xl font-extrabold text-brand-forest tabular-nums">
                        {a.emergencies.avg_resolution_minutes !== null ? `${a.emergencies.avg_resolution_minutes}m` : 'Unavailable'}
                      </div>
                      <div className="text-xs font-semibold text-brand-muted mt-1">Avg Resolution</div>
                    </div>
                    <div className="rounded-xl border border-brand-border bg-brand-canvas p-4">
                      <div className="text-2xl font-extrabold text-brand-forest tabular-nums">{a.operations.transport_total}</div>
                      <div className="text-xs font-semibold text-brand-muted mt-1">Transport Trips</div>
                    </div>
                    <div className="rounded-xl border border-brand-border bg-brand-canvas p-4">
                      <div className="text-2xl font-extrabold text-brand-forest tabular-nums">
                        {a.complaints.avg_resolution_hours !== null ? `${a.complaints.avg_resolution_hours}h` : 'Unavailable'}
                      </div>
                      <div className="text-xs font-semibold text-brand-muted mt-1">Avg Complaint Resolution</div>
                    </div>
                  </div>
                </SectionCard>
              </div>

              <SectionCard title="Caregiver Workload & Performance" subtitle="Approved caregivers during the selected period" icon="users">
                {a.operations.caregiver_workload.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm min-w-[640px]">
                      <thead>
                        <tr className="border-b border-brand-border text-brand-muted">
                          <th className="py-2 pr-3">Caregiver</th>
                          <th className="pr-3">Availability</th>
                          <th className="pr-3">Active Tasks</th>
                          <th className="pr-3">Completed</th>
                          <th className="pr-3">Emergencies</th>
                          <th>Avg Rating</th>
                        </tr>
                      </thead>
                      <tbody>
                        {a.operations.caregiver_workload.map((cg) => (
                          <tr key={cg.caregiver_id} className="border-b border-brand-border/50 last:border-0">
                            <td className="py-2.5 pr-3"><b>{cg.name}</b><div className="text-xs text-brand-muted">{cg.specialization}</div></td>
                            <td className="pr-3 capitalize">{cg.availability}</td>
                            <td className="pr-3 tabular-nums font-bold">{cg.active_tasks}</td>
                            <td className="pr-3 tabular-nums">{cg.completed_tasks}</td>
                            <td className="pr-3 tabular-nums">{cg.emergency_assignments}</td>
                            <td className="tabular-nums">{cg.average_rating !== null ? `${cg.average_rating} ★ (${cg.feedback_count})` : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState compact icon="users" title="No approved caregivers found" />
                )}
              </SectionCard>
            </div>
          )}

          {tab === 'exports' && (
            <div className="space-y-6">
              <SectionCard
                title="Generate & Download Report"
                subtitle="Uses the active date range and filter selections above. Every export is logged in the audit trail."
                icon="fileText"
              >
                <div className="space-y-4">
                  <Field
                    label="Report category"
                    options={allowedReports}
                    value={exportType}
                    onChange={(e) => setExportType(e.target.value)}
                  />
                  {!isAdmin && (
                    <p className="text-xs text-brand-muted">
                      Note: Full user directory exports (PII) are restricted to administrators only.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-3">
                    <button type="button" className="btn-primary btn-small" disabled={!!exportBusy} onClick={() => downloadReport('pdf')}>
                      <Icon name="fileText" className="w-4 h-4" />
                      {exportBusy === 'pdf' ? 'Generating PDF…' : 'Export PDF'}
                    </button>
                    <button type="button" className="btn-light btn-small" disabled={!!exportBusy} onClick={() => downloadReport('xlsx')}>
                      <Icon name="database" className="w-4 h-4" />
                      {exportBusy === 'xlsx' ? 'Generating Excel…' : 'Export Excel (.xlsx)'}
                    </button>
                    <button type="button" className="btn-light btn-small" disabled={!!exportBusy} onClick={() => downloadReport('csv')}>
                      <Icon name="chart" className="w-4 h-4" />
                      {exportBusy === 'csv' ? 'Generating CSV…' : 'Export CSV'}
                    </button>
                  </div>
                </div>
              </SectionCard>

              <SectionCard title="Export & Reporting History" subtitle="Audit trail of generated reports" icon="clock">
                {history.error ? (
                  <ErrorState error={history.error} onRetry={history.reload} />
                ) : !history.data ? (
                  <SkeletonRows rows={4} />
                ) : !history.data.exports.length ? (
                  <EmptyState compact icon="inbox" title="No reports exported yet" />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm min-w-[680px]">
                      <thead>
                        <tr className="border-b border-brand-border text-brand-muted">
                          <th className="py-2.5 pr-3">Generated</th>
                          <th className="pr-3">Report</th>
                          <th className="pr-3">Format</th>
                          <th className="pr-3">Rows</th>
                          <th className="pr-3">Generated By</th>
                          <th>Scope</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.data.exports.map((ex) => (
                          <tr key={ex.id} className="border-b border-brand-border/50 last:border-0">
                            <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDateTime(ex.created_at)}</td>
                            <td className="pr-3 font-semibold">{ex.report_type.replaceAll('_', ' ')}</td>
                            <td className="pr-3 uppercase font-mono text-xs font-bold">{ex.format}</td>
                            <td className="pr-3 tabular-nums">{ex.record_count}</td>
                            <td className="pr-3">{ex.generated_by_name} <span className="text-xs text-brand-muted">({ex.generated_by_role})</span></td>
                            <td className="text-xs capitalize text-brand-muted">{ex.access_scope.replaceAll('_', ' ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionCard>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default AnalyticsReports;
