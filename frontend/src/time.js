// The care service's local time zone. Scheduling checks use it on every device, whatever time
// zone the phone or computer is set to (the API applies the same rule).
export const APP_TIME_ZONE = 'Asia/Karachi';

// Current local date and time in Asia/Karachi: { date: 'YYYY-MM-DD', time: 'HH:MM' }.
export function nowInAppZone(at = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(at).map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const pad = (n) => String(n).padStart(2, '0');
export function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
// Whole days from `from` to `to` (both YYYY-MM-DD).
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const toMinutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

// Bookable transport time slots for a date: every 30 minutes from 06:00 to 21:30, and on today's
// date only slots at least 30 minutes from now (Asia/Karachi). Past dates have no slots.
export function transportSlots(dateStr, now = nowInAppZone()) {
  if (!dateStr || dateStr < now.date) return [];
  const earliest = dateStr === now.date ? toMinutes(now.time) + 30 : 0;
  const out = [];
  for (let m = 6 * 60; m <= 21 * 60 + 30; m += 30) if (m >= earliest) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return out;
}

// Same rule as the API: the date + time must be after "now" in Asia/Karachi.
export function scheduleError(dateStr, timeStr, now = nowInAppZone()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return 'Please choose a travel date.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr || '')) return 'Please choose a travel time.';
  if (dateStr < now.date) return 'This date has already passed. Please choose today or a later date.';
  if (dateStr === now.date && timeStr <= now.time) return `This time has already passed (it is now ${now.time} in Pakistan). Please choose a later time.`;
  return null;
}

// "Today", "Tomorrow", "In 5 days" / "Starts in 2 h 15 min" style indicator for an upcoming event.
export function countdownLabel(dateStr, timeStr, now = nowInAppZone()) {
  if (!dateStr) return '';
  const days = daysBetween(now.date, dateStr);
  if (days < 0) return '';
  if (days === 0) {
    if (!timeStr) return 'Today';
    const mins = toMinutes(timeStr) - toMinutes(now.time);
    if (mins < 0) return 'Earlier today';
    if (mins < 60) return `Today · in ${mins} min`;
    return `Today · in ${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
  }
  if (days === 1) return 'Tomorrow';
  if (days < 7) return `In ${days} days`;
  if (days < 14) return 'Next week';
  return `In ${Math.round(days / 7)} weeks`;
}

// Upcoming = not cancelled/completed and not yet past (Asia/Karachi). Everything else is history.
export function splitAppointments(list = [], now = nowInAppZone()) {
  const key = (a) => `${a.appointment_date || ''} ${a.appointment_time || ''}`;
  const isUpcoming = (a) => !['Cancelled', 'Completed'].includes(a.status) && a.appointment_date
    && (a.appointment_date > now.date || (a.appointment_date === now.date && (a.appointment_time || '23:59') >= now.time));
  const upcoming = list.filter(isUpcoming).sort((a, b) => key(a).localeCompare(key(b)));
  const history = list.filter((a) => !isUpcoming(a)).sort((a, b) => key(b).localeCompare(key(a)));
  return { upcoming, history };
}
