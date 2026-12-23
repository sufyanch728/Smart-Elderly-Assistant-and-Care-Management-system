import React, { useState } from 'react';
import { Icon } from './Icons.jsx';
import { fmtShortDate, fmtTime12 } from './DashboardShared.jsx';
import { countdownLabel, nowInAppZone, splitAppointments } from '../time.js';

const STATUS_STYLE = {
  Booked: 'bg-sky-50 text-sky-900 border-sky-200',
  Rescheduled: 'bg-amber-50 text-amber-900 border-amber-200',
  Completed: 'bg-emerald-50 text-emerald-900 border-emerald-200',
  Cancelled: 'bg-slate-100 text-slate-700 border-slate-200',
};
export function AppointmentStatus({ status }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${STATUS_STYLE[status] || 'bg-slate-100 text-slate-800 border-slate-200'}`}>
      {status || 'Booked'}
    </span>
  );
}
const fullDate = (d) => {
  const dt = new Date(`${d}T00:00:00`);
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

// One appointment reminder: doctor, date, time, reason, status, hospital/clinic, plus a countdown.
export function AppointmentCard({ a, showElderly = false, now, compact = false }) {
  const countdown = countdownLabel(a.appointment_date, a.appointment_time, now);
  const soon = /^Today|Tomorrow/.test(countdown);
  return (
    <article
      className={`rounded-2xl border bg-white p-4 shadow-card flex flex-col sm:flex-row gap-4 min-w-0 ${soon ? 'border-primary ring-2 ring-primary/20' : 'border-brand-border'}`}
      aria-label={`Appointment with ${a.provider || 'doctor'} on ${fullDate(a.appointment_date)} at ${fmtTime12(a.appointment_time)}`}
    >
      <div className={`shrink-0 rounded-xl px-4 py-3 text-center sm:min-w-[104px] ${soon ? 'bg-primary text-white' : 'bg-brand-mint/60 text-brand-forest'}`}>
        <span className="block text-xs font-bold uppercase tracking-wide">{fmtShortDate(a.appointment_date)}</span>
        <span className="block text-lg font-extrabold tabular-nums">{fmtTime12(a.appointment_time)}</span>
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-lg font-extrabold text-brand-forest break-words">{a.provider || 'Doctor not specified'}</h4>
          <AppointmentStatus status={a.status} />
          {countdown && <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${soon ? 'bg-accent/15 text-brand-forest' : 'bg-brand-canvas text-brand-muted'}`}>{countdown}</span>}
        </div>
        {showElderly && a.elderly_name && <p className="text-sm font-semibold text-brand-forest">For: {a.elderly_name}</p>}
        {!compact && <p className="text-sm text-brand-muted">{fullDate(a.appointment_date)} at {fmtTime12(a.appointment_time)}</p>}
        <p className="text-sm text-brand-forest"><span className="font-semibold">Reason:</span> {a.reason || 'Not specified'}</p>
        {a.location && (
          <p className="text-sm text-brand-muted inline-flex items-center gap-1">
            <Icon name="mapPin" className="w-3.5 h-3.5 text-primary" /> {a.location}
          </p>
        )}
      </div>
    </article>
  );
}

// Read-only appointment reminders: upcoming first (prominent), past/cancelled/completed as history.
export function AppointmentReminders({ appointments = [], showElderly = false, limit, emptyText = 'No upcoming appointments.', showHistory = true }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const now = nowInAppZone();
  const { upcoming, history } = splitAppointments(appointments, now);
  const shown = limit ? upcoming.slice(0, limit) : upcoming;
  return (
    <div className="space-y-4">
      <section aria-label="Upcoming appointments" className="space-y-3">
        {shown.length ? shown.map((a) => <AppointmentCard key={a.id} a={a} showElderly={showElderly} now={now} compact={Boolean(limit)} />)
          : <p className="rounded-xl border border-dashed border-brand-border bg-brand-canvas/40 p-5 text-center font-semibold text-brand-muted">{emptyText}</p>}
        {limit && upcoming.length > limit && <p className="text-sm text-brand-muted">+ {upcoming.length - limit} more upcoming</p>}
      </section>
      {showHistory && history.length > 0 && (
        <section aria-label="Appointment history" className="space-y-3">
          <button type="button" className="btn-light min-h-[44px]" aria-expanded={historyOpen} onClick={() => setHistoryOpen((o) => !o)}>
            {historyOpen ? 'Hide' : 'Show'} appointment history ({history.length})
          </button>
          {historyOpen && <div className="space-y-3 opacity-90">{history.map((a) => <AppointmentCard key={a.id} a={a} showElderly={showElderly} now={now} />)}</div>}
        </section>
      )}
    </div>
  );
}
