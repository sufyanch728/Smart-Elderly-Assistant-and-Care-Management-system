import React from 'react';
import { Icon } from './Icons.jsx';
import { splitAppointments } from '../time.js';

export const ROLES = ['admin', 'coordinator', 'caregiver', 'family', 'elderly'];

export const ROLE_META = {
  elderly: { label: 'Elderly User', short: 'Elderly', badge: 'bg-brand-mint text-brand-forest' },
  family: { label: 'Family Member', short: 'Family', badge: 'bg-sky-50 text-sky-900 border border-sky-200' },
  caregiver: { label: 'Caregiver', short: 'Caregiver', badge: 'bg-emerald-50 text-emerald-900 border border-emerald-200' },
  coordinator: { label: 'Coordinator', short: 'Coordinator', badge: 'bg-amber-50 text-amber-900 border border-amber-200' },
  admin: { label: 'Administrator', short: 'Admin', badge: 'bg-brand-forest text-white' },
};

// Greeting from the user's own computer clock (browser local time zone, never a fixed zone).
// Morning 05:00–11:59, Afternoon 12:00–16:59, Evening 17:00–20:59, Night 21:00–04:59.
export function greetingForHour(date = new Date()) {
  const h = date.getHours();
  if (h >= 5 && h < 12) return 'Good Morning';
  if (h >= 12 && h < 17) return 'Good Afternoon';
  if (h >= 17 && h < 21) return 'Good Evening';
  return 'Good Night';
}

// Current local time that re-renders the component every `intervalMs` (default 30 s), so the
// greeting and "x min ago" labels stay correct while the page is open. The timer is cleared on unmount.
export function useLocalNow(intervalMs = 30000) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

// Date + time in the user's local time zone and their locale's 12/24-hour preference,
// e.g. "Dec 26, 2026, 8:48 PM" (en-US) or "26 Dec 2026, 20:48" (en-GB).
export function fmtLocalDateTime(date) {
  if (!date) return '—';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

export function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'SC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isToday(dateStr) {
  if (!dateStr) return false;
  return String(dateStr).slice(0, 10) === todayIso();
}

export function fmtShortDate(dateStr) {
  if (!dateStr) return '—';
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr}T00:00:00` : dateStr;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  if (isToday(iso)) return 'Today';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function fmtTime12(timeStr) {
  if (!timeStr) return '—';
  const m = String(timeStr).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return String(timeStr);
  let h = Number(m[1]);
  const min = m[2];
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${min} ${ampm}`;
}

// Upcoming (not cancelled/completed, not yet past) appointments, soonest first. "Now" is
// Asia/Karachi time on every device, matching the API's scheduling rules.
export function sortUpcomingAppointments(appointments = []) {
  return splitAppointments(appointments).upcoming;
}

export function RoleBadge({ role }) {
  const meta = ROLE_META[role] || { short: role, badge: 'bg-slate-100 text-slate-800' };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold tracking-wide ${meta.badge}`}>
      {meta.short}
    </span>
  );
}

const PRIORITY_STYLES = {
  urgent: 'bg-red-100 text-red-900 border border-red-200',
  high: 'bg-amber-100 text-amber-900 border border-amber-200',
  normal: 'bg-slate-100 text-slate-700 border border-slate-200',
  low: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
};

export function PriorityBadge({ priority = 'normal' }) {
  const key = String(priority).toLowerCase();
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold capitalize ${PRIORITY_STYLES[key] || PRIORITY_STYLES.normal}`}>
      {key === 'urgent' && <span className="w-1.5 h-1.5 rounded-full bg-danger" aria-hidden="true" />}
      {key}
    </span>
  );
}

export function GreetingBanner({ title, subtitle, role, meta, actions, large = false }) {
  return (
    <section className="rounded-2xl bg-brand-forest text-white border border-brand-forest/90 shadow-card overflow-hidden">
      <div className={`flex flex-col lg:flex-row lg:items-center justify-between gap-5 ${large ? 'p-6 sm:p-8' : 'p-5 sm:p-6'}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 mb-2">
            {role && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-semibold tracking-wide text-brand-mint border border-white/15">
                <span className="w-1.5 h-1.5 rounded-full bg-brand-mint" aria-hidden="true" />
                {ROLE_META[role]?.label || role}
              </span>
            )}
            {meta && <span className="text-xs sm:text-sm text-brand-mint/85">{meta}</span>}
          </div>
          <h2 className={`font-extrabold tracking-tight text-white ${large ? 'text-2xl sm:text-3xl lg:text-[2.1rem]' : 'text-2xl sm:text-[1.75rem]'}`}>
            {title}
          </h2>
          {subtitle && (
            <p className={`mt-1.5 text-brand-mint/90 max-w-2xl leading-relaxed ${large ? 'text-base sm:text-lg' : 'text-sm sm:text-[15px]'}`}>
              {subtitle}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-3 shrink-0">{actions}</div>}
      </div>
    </section>
  );
}

const TONE_MAP = {
  teal: { iconBg: 'bg-brand-mint/70 text-brand-teal', value: 'text-brand-forest', ring: 'border-brand-border' },
  neutral: { iconBg: 'bg-slate-100 text-slate-700', value: 'text-brand-forest', ring: 'border-brand-border' },
  amber: { iconBg: 'bg-amber-100 text-amber-800', value: 'text-brand-forest', ring: 'border-amber-200' },
  danger: { iconBg: 'bg-red-100 text-danger', value: 'text-red-900', ring: 'border-red-300 bg-red-50/60' },
  blue: { iconBg: 'bg-sky-100 text-sky-800', value: 'text-brand-forest', ring: 'border-brand-border' },
  emerald: { iconBg: 'bg-emerald-100 text-emerald-800', value: 'text-brand-forest', ring: 'border-brand-border' },
};

export function KpiCard({ icon, label, value, subtext, tone = 'teal', onClick, alertWhenPositive = false }) {
  const numeric = typeof value === 'number' ? value : Number(value);
  const isAlert = alertWhenPositive && numeric > 0;
  const t = TONE_MAP[isAlert ? 'danger' : tone] || TONE_MAP.teal;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`kpi-card group rounded-2xl border bg-white p-4 sm:p-5 shadow-card text-left w-full min-w-0 flex flex-col justify-between transition-colors duration-150 ${t.ring} ${
        onClick ? 'hover:border-primary hover:bg-brand-canvas/40 cursor-pointer' : ''
      }`}
    >
      <div className="kpi-card-head">
        <p className="kpi-card-label text-sm font-semibold text-brand-muted leading-snug">{label}</p>
        <p className={`kpi-card-value text-2xl sm:text-3xl font-extrabold tabular-nums tracking-tight mt-1.5 ${t.value}`}>
          {value ?? '—'}
        </p>
        {icon && (
          <span className={`kpi-card-icon inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${t.iconBg}`}>
            <Icon name={icon} className="w-5 h-5" />
          </span>
        )}
      </div>
      {(subtext || isAlert) && (
        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs sm:text-sm min-w-0">
          <span className={`min-w-0 break-words ${isAlert ? 'font-bold text-red-800' : 'text-brand-muted'}`}>
            {isAlert ? 'Needs immediate attention' : subtext}
          </span>
          {onClick && (
            <Icon
              name="arrowRight"
              className="w-4 h-4 shrink-0 text-brand-muted group-hover:text-primary group-hover:translate-x-0.5 transition-transform"
            />
          )}
        </div>
      )}
    </Tag>
  );
}

export function SectionCard({ title, subtitle, icon, action, className = '', bodyClassName = '', children }) {
  return (
    <section className={`rounded-2xl border border-brand-border bg-white shadow-card flex flex-col min-w-0 ${className}`}>
      {(title || action) && (
        <header className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 border-b border-brand-border/70">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {icon && (
              <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-canvas text-brand-teal">
                <Icon name={icon} className="w-4 h-4" />
              </span>
            )}
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-brand-forest leading-snug">{title}</h3>
              {subtitle && <p className="text-xs sm:text-sm text-brand-muted mt-0.5">{subtitle}</p>}
            </div>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={`p-5 flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function TextActionLink({ children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 text-sm font-bold text-primary hover:text-brand-teal-dark transition-colors py-1"
    >
      <span>{children}</span>
      <Icon name="arrowRight" className="w-4 h-4" />
    </button>
  );
}

export function EmptyState({ icon = 'inbox', title, description, action, compact = false }) {
  return (
    <div className={`flex flex-col items-center justify-center text-center ${compact ? 'py-6 px-3' : 'py-10 px-4'}`}>
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-canvas text-brand-muted border border-brand-border mb-3">
        <Icon name={icon} className="w-5 h-5" />
      </span>
      <p className="font-bold text-brand-forest text-[15px]">{title}</p>
      {description && <p className="text-sm text-brand-muted mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const ACTIVE_EMERGENCY_STATUSES = ['Active', 'New', 'Acknowledged', 'Assigned', 'Responding'];
export const isEmergencyActive = (status) => ACTIVE_EMERGENCY_STATUSES.includes(status);

export function ActiveEmergencyBanner({ alerts = [], onOpen, large = false }) {
  const active = alerts.filter((a) => isEmergencyActive(a.status));
  if (!active.length) return null;
  const first = active[0];
  return (
    <div
      role="alert"
      className="rounded-2xl border-2 border-danger/50 bg-red-50 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-card"
    >
      <div className="flex items-start gap-3 min-w-0">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-danger text-white">
          <Icon name="siren" className="w-6 h-6" />
        </span>
        <div className="min-w-0">
          <p className={`font-extrabold text-red-950 ${large ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'}`}>
            {active.length} active emergency alert{active.length === 1 ? '' : 's'}
          </p>
          <p className={`text-red-900 mt-0.5 ${large ? 'text-base' : 'text-sm'}`}>
            <b>{first.alert_type}</b>
            {first.elderly_name ? ` — ${first.elderly_name}` : ''}: {first.description}
          </p>
        </div>
      </div>
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          className="btn-danger btn-small shrink-0"
        >
          View alert{active.length === 1 ? '' : 's'}
        </button>
      )}
    </div>
  );
}

const REQUEST_STEPS = ['Submitted', 'Assigned', 'In Progress', 'Completed'];

export function RequestStepper({ status }) {
  if (status === 'Cancelled') {
    return (
      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
        <Icon name="close" className="w-3.5 h-3.5" /> Cancelled
      </p>
    );
  }
  const currentIdx = REQUEST_STEPS.indexOf(status);
  return (
    <div className="mt-3" aria-label={`Request progress: ${status}`}>
      <div className="flex items-center gap-1.5">
        {REQUEST_STEPS.map((step, i) => {
          const done = currentIdx >= i;
          return (
            <React.Fragment key={step}>
              <div className="flex-1 min-w-0">
                <div className={`h-1.5 rounded-full transition-colors ${done ? 'bg-primary' : 'bg-brand-border'}`} />
                <span className={`block mt-1 text-[11px] font-semibold truncate ${done ? 'text-brand-forest' : 'text-brand-muted/70'}`}>
                  {step}
                </span>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

// ---------- Accessible Data Visualization Widgets ----------

function ChartTable({ rows, cols }) {
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer font-semibold text-primary hover:text-brand-teal-dark select-none">
        View as table
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-brand-border text-brand-muted text-xs uppercase tracking-wide">
              {cols.map((c) => (
                <th key={c} className="py-1.5 pr-3 font-semibold">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-brand-border/50 last:border-0">
                {r.map((c, j) => (
                  <td key={j} className="py-1.5 pr-3 tabular-nums text-brand-forest">{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Tooltip({ children }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute z-20 -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-brand-forest px-2.5 py-1 text-xs font-bold text-white opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition-opacity shadow-card"
    >
      {children}
    </span>
  );
}

export function HBarChart({ data = [], unit = 'items', barColor = 'bg-primary', showTable = true }) {
  const max = Math.max(1, ...data.map((d) => Number(d.value) || 0));
  return (
    <div className="hbar-container min-w-0">
      <ul className="space-y-3">
        {data.map((d) => {
          const val = Number(d.value) || 0;
          const pct = val ? Math.max(3, (val / max) * 100) : 0;
          return (
            <li key={d.label} className="hbar-row">
              <span className="text-sm font-semibold text-brand-forest truncate min-w-0" title={d.label}>
                {d.label}
              </span>
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative flex-1 min-w-0 h-5 bg-brand-canvas rounded-md border border-brand-border/60">
                  <div
                    tabIndex={0}
                    aria-label={`${d.label}: ${val} ${unit}`}
                    className={`group absolute inset-y-0 left-0 rounded-md ${d.color || barColor} outline-none focus:ring-2 focus:ring-primary/40 transition-all duration-300`}
                    style={{ width: `${pct}%` }}
                  >
                    <Tooltip>{d.label}: {val} {unit}</Tooltip>
                  </div>
                </div>
                <span className="min-w-[1.75rem] shrink-0 text-right text-sm font-extrabold tabular-nums text-brand-forest">
                  {val}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {showTable && (
        <ChartTable
          cols={['Category', `Count (${unit})`]}
          rows={data.map((d) => [d.label, d.value])}
        />
      )}
    </div>
  );
}

export function ColumnChart({ data = [], unit = 'registrations', summaryText }) {
  if (!data.length) return null;
  const max = Math.max(1, ...data.map((d) => Number(d.count) || 0));
  const total = data.reduce((s, d) => s + (Number(d.count) || 0), 0);
  const lab = (d) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  return (
    <div>
      <div className="flex items-stretch gap-2.5">
        <div className="flex flex-col justify-between text-xs font-semibold text-brand-muted tabular-nums py-0.5 min-w-[1.5rem] shrink-0 text-right">
          <span>{max}</span>
          <span>0</span>
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-end gap-1 h-40 border-b border-brand-border">
            {data.map((d) => {
              const count = Number(d.count) || 0;
              return (
                <div key={d.date} className="relative flex-1 h-full flex items-end">
                  <div
                    tabIndex={0}
                    aria-label={`${lab(d.date)}: ${count} ${unit}`}
                    className={`group relative w-full rounded-t-md outline-none focus:ring-2 focus:ring-primary/40 transition-all ${
                      count ? 'bg-primary hover:bg-brand-teal-dark' : 'bg-brand-canvas'
                    }`}
                    style={{ height: count ? `${Math.max(6, (count / max) * 100)}%` : '3px' }}
                  >
                    <Tooltip>{lab(d.date)}: {count}</Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-between gap-2 text-xs font-medium text-brand-muted mt-2">
            <span className="truncate">{lab(data[0].date)}</span>
            <span className="truncate text-right">{lab(data[data.length - 1].date)}</span>
          </div>
        </div>
      </div>
      <p className="text-sm text-brand-muted mt-3">
        {summaryText ?? `${total} ${total === 1 ? unit.replace(/s$/, '') : unit} in the last ${data.length} days`}
      </p>
      <ChartTable cols={['Date', unit[0].toUpperCase() + unit.slice(1)]} rows={data.map((d) => [lab(d.date), d.count])} />
    </div>
  );
}

export function DonutChart({ segments = [], totalLabel = 'Total' }) {
  const total = segments.reduce((s, x) => s + (Number(x.value) || 0), 0);
  const size = 148;
  const stroke = 20;
  const radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="donut-container min-w-0">
      <div className="donut-layout">
        <div className="donut-svg-wrap relative">
          <svg viewBox={`0 0 ${size} ${size}`} className="-rotate-90 w-full h-full" aria-hidden="true">
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="#e9f0ed"
              strokeWidth={stroke}
            />
            {total > 0 &&
              segments.map((seg) => {
                const val = Number(seg.value) || 0;
                if (!val) return null;
                const dash = (val / total) * circ;
                const el = (
                  <circle
                    key={seg.label}
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={stroke}
                    strokeDasharray={`${dash} ${circ - dash}`}
                    strokeDashoffset={-offset}
                    strokeLinecap="butt"
                  />
                );
                offset += dash;
                return el;
              })}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
            <span className="text-2xl font-extrabold tabular-nums text-brand-forest leading-none">{total}</span>
            <span className="text-xs font-semibold text-brand-muted mt-1">{totalLabel}</span>
          </div>
        </div>

        <ul className="donut-legend space-y-2.5">
          {segments.map((seg) => {
            const val = Number(seg.value) || 0;
            const pct = total ? Math.round((val / total) * 100) : 0;
            return (
              <li key={seg.label} className="flex items-center justify-between gap-2 text-sm min-w-0">
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-3 w-3 rounded-sm shrink-0"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-brand-forest truncate">{seg.label}</span>
                </span>
                <span className="tabular-nums font-bold text-brand-forest whitespace-nowrap shrink-0">
                  {val} <span className="font-medium text-brand-muted">({pct}%)</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export function LineTrendChart({ data = [], series = [], labelKey = 'date', title = 'Trend chart' }) {
  if (!data.length || !series.length) return null;
  const width = 640;
  const height = 190;
  const padL = 36;
  const padR = 16;
  const padT = 14;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0)));
  const xAt = (i) => (data.length === 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW);
  const yAt = (v) => padT + plotH - ((Number(v) || 0) / maxVal) * plotH;
  const formatLbl = (val) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(val))) {
      return new Date(`${val}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    }
    return String(val);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 mb-2 text-xs font-semibold">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5 text-brand-forest">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} aria-hidden="true" />
            {s.label}
          </span>
        ))}
      </div>
      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[320px] h-auto" role="img" aria-label={title}>
          {[0, 0.5, 1].map((f) => {
            const y = padT + plotH * (1 - f);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#d4e0dc" strokeDasharray={f === 0 ? '' : '3 3'} />
                <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#4a5d59">
                  {Math.round(maxVal * f)}
                </text>
              </g>
            );
          })}
          {series.map((s) => {
            const pts = data.map((d, i) => `${xAt(i)},${yAt(d[s.key])}`).join(' ');
            return (
              <g key={s.key}>
                <polyline fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" points={pts} />
                {data.length <= 31 && data.map((d, i) => (
                  <circle key={`${s.key}-${i}`} cx={xAt(i)} cy={yAt(d[s.key])} r="2.8" fill={s.color}>
                    <title>{`${s.label} (${formatLbl(d[labelKey])}): ${d[s.key] || 0}`}</title>
                  </circle>
                ))}
              </g>
            );
          })}
          <text x={padL} y={height - 6} textAnchor="start" fontSize="10" fill="#4a5d59">{formatLbl(data[0][labelKey])}</text>
          {data.length > 2 && (
            <text x={padL + plotW / 2} y={height - 6} textAnchor="middle" fontSize="10" fill="#4a5d59">
              {formatLbl(data[Math.floor(data.length / 2)][labelKey])}
            </text>
          )}
          <text x={width - padR} y={height - 6} textAnchor="end" fontSize="10" fill="#4a5d59">{formatLbl(data[data.length - 1][labelKey])}</text>
        </svg>
      </div>
      <ChartTable
        cols={['Period', ...series.map((s) => s.label)]}
        rows={data.slice(-14).map((d) => [formatLbl(d[labelKey]), ...series.map((s) => d[s.key] ?? 0)])}
      />
    </div>
  );
}
