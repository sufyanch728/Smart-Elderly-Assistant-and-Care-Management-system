// Scheduling rules shared by the API. All "is it in the future?" checks use the care service's
// local time zone (Asia/Karachi), never the server's own clock zone, so the result is the same on
// a laptop, in Docker and on Vercel (which runs in UTC).
export const APP_TIME_ZONE='Asia/Karachi';

// Current local date and time in the app time zone: { date:'YYYY-MM-DD', time:'HH:MM' }.
export function nowInAppZone(at=new Date()){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{ timeZone:APP_TIME_ZONE, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(at).map(x=>[x.type,x.value]));
  return { date:`${p.year}-${p.month}-${p.day}`, time:`${p.hour}:${p.minute}` };
}

const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
const TIME_RE=/^([01]\d|2[0-3]):[0-5]\d$/;
// A real calendar date (rejects 2027-02-30, 2027-13-01, ...).
export const isValidDate=d=>{ if(!DATE_RE.test(String(d||''))) return false; const t=new Date(`${d}T00:00:00Z`); return !Number.isNaN(t.getTime())&&t.toISOString().slice(0,10)===d; };
export const isValidTime=t=>TIME_RE.test(String(t||''));

// Validates a date + time pair that must be strictly in the future (Asia/Karachi).
// Returns an error message, or null when the schedule is acceptable.
export function futureScheduleError(date,time,{ what='Transport', at=new Date() }={}){
  if(!isValidDate(date)) return `Please choose a valid ${what.toLowerCase()} date (YYYY-MM-DD).`;
  if(!isValidTime(time)) return `Please choose a valid ${what.toLowerCase()} time (HH:MM, 24-hour).`;
  const now=nowInAppZone(at);
  if(date<now.date) return `${what} cannot be scheduled for a date that has already passed.`;
  if(date===now.date&&time<=now.time) return `${what} cannot be scheduled for a time that has already passed today (current time ${now.time}, Pakistan time).`;
  return null;
}
