import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';

export const TABLES = {
  users: ['id','name','email','phone','password_hash','role','status','reset_token','token_version','auth_user_id','auth_provider','email_verified_at','avatar_path','created_at','updated_at'],
  elderly_profiles: ['id','user_id','date_of_birth','address','assistance_requirements','emergency_notes','blood_group','created_at','updated_at'],
  family_members: ['id','elderly_id','user_id','name','relationship','phone','email','is_emergency_contact','priority','created_at','updated_at'],
  caregivers: ['id','user_id','specialization','availability','status','created_at','updated_at'],
  service_categories: ['id','name','description','is_active','created_at','updated_at'],
  assistance_requests: ['id','elderly_id','requested_by','category','description','priority','assigned_caregiver_id','status','created_at','updated_at','completed_at'],
  caregiver_tasks: ['id','request_id','caregiver_id','elderly_id','description','status','notes','created_at','updated_at','completed_at'],
  medications: ['id','elderly_id','name','dosage','schedule_time','frequency','start_date','end_date','reminder_status','created_at','updated_at'],
  medication_records: ['id','medication_id','elderly_id','status','recorded_by','recorded_at','created_at','updated_at'],
  appointments: ['id','elderly_id','provider','location','appointment_date','appointment_time','reason','status','created_at','updated_at'],
  emergency_alerts: ['id','reference_code','elderly_id','reported_by','category','alert_type','priority','description','location_text','location_lat','location_lng','location_shared','assigned_caregiver_id','status','outcome','resolution_summary','acknowledged_at','acknowledged_by','assigned_at','assigned_by','responding_at','arrived_at','resolved_at','resolved_by','closed_at','closed_by','escalated','escalation_level','last_escalated_at','created_at','updated_at'],
  emergency_notifications: ['id','alert_id','family_member_id','contact_name','phone','priority','delivery_status','created_at','updated_at'],
  emergency_events: ['id','alert_id','actor_id','event_type','previous_status','new_status','caregiver_id','message','metadata','created_at','updated_at'],
  emergency_assignments: ['id','alert_id','caregiver_id','assigned_by','status','decline_reason','responded_at','arrived_at','completed_at','created_at','updated_at'],
  escalation_rules: ['id','name','category','priority','unacknowledged_minutes','escalate_to_role','notify_backup_staff','is_active','created_at','updated_at'],
  escalation_logs: ['id','alert_id','rule_id','escalation_level','target_role','notified_count','status','message','created_at','updated_at'],
  transport_requests: ['id','elderly_id','requested_by','destination','pickup_location','travel_date','travel_time','assigned_provider','assigned_caregiver_id','status','notes','created_at','updated_at'],
  notifications: ['id','user_id','type','title','message','channel','priority','status','delivery_status','dedupe_key','retry_count','last_error','sent_at','read_at','ref_type','ref_id','created_at','updated_at'],
  notification_preferences: ['id','user_id','request_updates','medication_reminders','appointment_reminders','emergency_alerts','transport_updates','complaint_updates','email_enabled','email_emergency','email_assignments','email_complaints','email_reminders','created_at','updated_at'],
  notification_deliveries: ['id','notification_id','user_id','channel','provider','recipient','priority','status','attempts','max_attempts','dedupe_key','provider_message_id','error_message','last_attempt_at','created_at','updated_at'],
  feedback: ['id','request_id','elderly_id','caregiver_id','submitted_by','rating','comments','created_at','updated_at'],
  audit_logs: ['id','user_id','action','entity_type','entity_id','details','created_at','updated_at'],
  settings: ['id','key','value','created_at','updated_at'],
  complaint_categories: ['id','name','description','is_active','created_at','updated_at'],
  complaints: ['id','complaint_reference','submitted_by','elderly_profile_id','category','subject','description','related_request_id','related_appointment_id','status','priority','assigned_to','resolution_summary','resolved_at','created_at','updated_at'],
  complaint_activities: ['id','complaint_id','actor_id','activity_type','is_internal','previous_status','new_status','message','created_at','updated_at'],
  report_exports: ['id','generated_by','report_type','format','filters_json','record_count','file_name','access_scope','created_at','updated_at']
};

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const DB_MODE = supabaseUrl && supabaseKey ? 'supabase' : 'local-sqlite';
const supabase = DB_MODE === 'supabase' ? createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } }) : null;

let sqlite = null;
if (DB_MODE === 'local-sqlite') {
  const { DatabaseSync } = await import('node:sqlite');
  // SQLITE_PATH lets tests use a throwaway database; default is backend/data/smart-elderly.db.
  const file = process.env.SQLITE_PATH || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'smart-elderly.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  sqlite = new DatabaseSync(file);
  for (const [table, cols] of Object.entries(TABLES)) {
    sqlite.exec(`CREATE TABLE IF NOT EXISTS ${table} (${cols.map(c => `${c} TEXT`).join(', ')}, PRIMARY KEY(id))`);
    // Local-mode migration: add columns introduced after the database file was created.
    const existing = new Set(sqlite.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
    for (const c of cols) if (!existing.has(c)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${c} TEXT`);
  }
  // Local equivalent of migration 002: indexes and an append-only audit log.
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
    CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_complaints_reference ON complaints(complaint_reference);
    CREATE INDEX IF NOT EXISTS idx_complaints_submitted_by ON complaints(submitted_by);
    CREATE INDEX IF NOT EXISTS idx_complaints_elderly ON complaints(elderly_profile_id);
    CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
    CREATE INDEX IF NOT EXISTS idx_complaints_category ON complaints(category);
    CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints(created_at);
    CREATE INDEX IF NOT EXISTS idx_complaint_activities_complaint ON complaint_activities(complaint_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_emergency_alerts_assigned_cg ON emergency_alerts(assigned_caregiver_id);
    CREATE INDEX IF NOT EXISTS idx_emergency_alerts_priority ON emergency_alerts(priority);
    CREATE INDEX IF NOT EXISTS idx_emergency_alerts_category ON emergency_alerts(category);
    CREATE INDEX IF NOT EXISTS idx_emergency_alerts_created ON emergency_alerts(created_at);
    CREATE INDEX IF NOT EXISTS idx_emergency_events_alert ON emergency_events(alert_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_emergency_assignments_alert ON emergency_assignments(alert_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_emergency_assignments_cg ON emergency_assignments(caregiver_id, status);
    CREATE INDEX IF NOT EXISTS idx_escalation_logs_alert ON escalation_logs(alert_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(user_id, dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_notif_deliveries_status ON notification_deliveries(status, channel);
    CREATE INDEX IF NOT EXISTS idx_notif_deliveries_dedupe ON notification_deliveries(dedupe_key, channel, user_id);
    CREATE INDEX IF NOT EXISTS idx_report_exports_created ON report_exports(created_at);
    CREATE INDEX IF NOT EXISTS idx_requests_created ON assistance_requests(created_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON caregiver_tasks(status);
    CREATE INDEX IF NOT EXISTS idx_med_records_elderly_date ON medication_records(elderly_id, recorded_at);
    CREATE INDEX IF NOT EXISTS idx_appts_date_status ON appointments(appointment_date, status);
    CREATE INDEX IF NOT EXISTS idx_transport_status_date ON transport_requests(status, travel_date);
    CREATE INDEX IF NOT EXISTS idx_family_members_user ON family_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_dedupe_key ON notifications(dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_notifications_ref ON notifications(ref_type, ref_id);
    CREATE INDEX IF NOT EXISTS idx_med_records_medication ON medication_records(medication_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_requests_assigned_cg ON assistance_requests(assigned_caregiver_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_request ON caregiver_tasks(request_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_elderly ON caregiver_tasks(elderly_id);
    CREATE INDEX IF NOT EXISTS idx_transport_elderly ON transport_requests(elderly_id);
    CREATE INDEX IF NOT EXISTS idx_transport_assigned_cg ON transport_requests(assigned_caregiver_id);
    CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;`);
}

// Verifies the database is reachable and has the expected schema. Throws an Error with an
// actionable message; used at startup (fail fast) and by /api/health.
export async function checkDatabase() {
  if (!supabase) { sqlite.prepare('SELECT 1').get(); return { mode: DB_MODE, ok: true }; }
  if (String(supabaseKey).startsWith('sb_publishable_')) throw new Error('SUPABASE_SERVICE_ROLE_KEY is a publishable (public) key. Use the secret key (sb_secret_...) from Supabase > Project Settings > API Keys.');
  let result;
  const authCols = process.env.AUTH_MODE === 'supabase' ? 'id,token_version,auth_user_id,auth_provider,email_verified_at' : 'id,token_version';
  try { result = await supabase.from('users').select(authCols).limit(1); }
  catch (e) { throw new Error(`Cannot reach Supabase at ${supabaseUrl}: ${e.message}`); }
  const { error } = result;
  if (!error) return { mode: DB_MODE, ok: true };
  if (error.code === '42501') throw new Error('Supabase denied access to the tables. Run the GRANT statements in database/supabase-schema.sql for service_role.');
  if (error.code === '42703' || /token_version/.test(error.message)) {
    if (/auth_user_id|auth_provider|email_verified_at/.test(error.message)) {
      throw new Error('Supabase schema is out of date: Migration 003 columns are missing on users. Review and run database/migrations/003_supabase_auth_link.sql before enabling AUTH_MODE=supabase.');
    }
    throw new Error('Supabase schema is out of date: column users.token_version is missing. Run database/migrations/001_add_token_version.sql in the Supabase SQL Editor.');
  }
  if (error.code === '42P01' || error.code === 'PGRST205') throw new Error('Supabase tables are missing. Run database/supabase-schema.sql in the Supabase SQL Editor.');
  if (/Invalid API key|JWT|apikey/i.test(error.message)) throw new Error('Supabase rejected SUPABASE_SERVICE_ROLE_KEY. Check that it is this project\'s secret key.');
  throw new Error(`Supabase check failed: ${error.message}`);
}
export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();
const clean = (table, row) => Object.fromEntries(Object.entries(row).filter(([k,v]) => TABLES[table].includes(k) && v !== undefined).map(([k,v]) => [k, v === null ? null : String(v)]));

// ---------- Performance helpers (results are identical to plain per-call queries) ----------
// Prepared statements are reused instead of being re-compiled on every call (local SQLite mode).
const stmts = new Map();
const stmt = sql => { let s = stmts.get(sql); if (!s) { s = sqlite.prepare(sql); stmts.set(sql, s); } return s; };
// Identical reads that are *in flight at the same moment* share one database round trip (e.g. a
// list endpoint looking up the same elderly profile for 50 rows, or a dashboard's parallel API
// calls each loading the session user). Nothing is cached after the query settles, and any write
// to a table drops its in-flight entries (before and after the write), so a read that starts
// after a write never sees older data. Every caller receives its own copy of the rows.
const inflight = new Map();
function shared(table, key, run) {
  const k = `${table}|${key}`;
  let p = inflight.get(k);
  if (!p) {
    p = run();
    inflight.set(k, p);
    const done = () => { if (inflight.get(k) === p) inflight.delete(k); };
    p.then(done, done);
  }
  return p.then(rows => rows.map(r => ({ ...r })));
}
function invalidate(table) { const prefix = `${table}|`; for (const k of inflight.keys()) if (k.startsWith(prefix)) inflight.delete(k); }
async function written(table, fn) { invalidate(table); try { return await fn(); } finally { invalidate(table); } }

async function query(table, filters, limit) {
  if (supabase) {
    let q = supabase.from(table).select('*').order('created_at', { ascending: false });
    for (const [k,v] of Object.entries(filters)) q = q.eq(k, v);
    if (limit) q = q.limit(limit);
    const { data, error } = await q; if (error) throw new Error(error.message); return data || [];
  }
  const keys = Object.keys(filters);
  const where = keys.length ? ` WHERE ${keys.map(k => `${k}=?`).join(' AND ')}` : '';
  return stmt(`SELECT * FROM ${table}${where} ORDER BY created_at DESC${limit ? ` LIMIT ${Number(limit)}` : ''}`).all(...keys.map(k => String(filters[k])));
}
const readKey = (filters, limit) => `${limit || 0}|${JSON.stringify(Object.entries(filters))}`;

export async function all(table, filters = {}) { return shared(table, readKey(filters, 0), () => query(table, filters, 0)); }
// get/one return the first row of the same ordered result as all(); LIMIT 1 avoids fetching the rest.
export async function get(table, id) { const rows = await shared(table, readKey({ id }, 1), () => query(table, { id }, 1)); return rows[0] || null; }
export async function one(table, filters) { const rows = await shared(table, readKey(filters, 1), () => query(table, filters, 1)); return rows[0] || null; }
// Rows whose `column` is one of `values` (same order as all(): newest first). Replaces per-row
// get() lookups (N+1) with one query per 100 ids. Missing/blank values are ignored.
export async function allIn(table, column, values) {
  const ids = [...new Set((values || []).filter(v => v !== undefined && v !== null && v !== '').map(String))].sort();
  if (!ids.length) return [];
  const chunks = []; for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  const parts = await Promise.all(chunks.map(c => shared(table, `in|${column}|${JSON.stringify(c)}`, async () => {
    if (supabase) {
      const { data, error } = await supabase.from(table).select('*').in(column, c).order('created_at', { ascending: false });
      if (error) throw new Error(error.message); return data || [];
    }
    return stmt(`SELECT * FROM ${table} WHERE ${column} IN (${c.map(() => '?').join(',')}) ORDER BY created_at DESC`).all(...c);
  })));
  if (parts.length === 1) return parts[0];
  return parts.flat().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}
// id -> row map for a set of ids (one query instead of one get() per id).
export async function mapByIds(table, ids) { return new Map((await allIn(table, 'id', ids)).map(r => [r.id, r])); }
export async function insert(table, row) {
  const data = clean(table, { id: uid(), created_at: now(), updated_at: now(), ...row });
  if (supabase) return written(table, async () => { const { data: out, error } = await supabase.from(table).insert(data).select().single(); if (error) throw new Error(error.message); return out; });
  const cols = Object.keys(data);
  await written(table, () => stmt(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).run(...cols.map(c => data[c])));
  return get(table, data.id);
}
export async function update(table, id, row) {
  const data = clean(table, { ...row, updated_at: now() }); delete data.id;
  if (supabase) return written(table, async () => { const { data: out, error } = await supabase.from(table).update(data).eq('id', id).select().single(); if (error) throw new Error(error.message); return out; });
  const cols = Object.keys(data);
  await written(table, () => stmt(`UPDATE ${table} SET ${cols.map(c=>`${c}=?`).join(',')} WHERE id=?`).run(...cols.map(c=>data[c]), id));
  return get(table, id);
}
export async function remove(table, id) {
  if (supabase) return written(table, async () => { const { error } = await supabase.from(table).delete().eq('id', id); if (error) throw new Error(error.message); return true; });
  await written(table, () => stmt(`DELETE FROM ${table} WHERE id=?`).run(id)); return true;
}

export async function seedIfEmpty() {
  // Demo data is opt-in in Supabase mode: set SEED_DEMO_DATA=true in .env to load it.
  if (DB_MODE === 'supabase' && process.env.SEED_DEMO_DATA !== 'true') return;
  if ((await all('users')).length) return;
  const hash = p => bcrypt.hashSync(p, 10);
  const mkUser = (name,email,phone,role,pw) => insert('users',{name,email,phone,role,password_hash:hash(pw),status:'active'});
  const elderly = await mkUser('Muhammad Ahmad','elderly@demo.local','0300-1111111','elderly','elderly123');
  const family = await mkUser('Fatima Ahmad','family@demo.local','0300-2222222','family','family123');
  const caregiverUser = await mkUser('Ali Hassan','caregiver@demo.local','0300-3333333','caregiver','caregiver123');
  const caregiver2User = await mkUser('Sara Khan','caregiver2@demo.local','0300-3334444','caregiver','caregiver123');
  const coordinator = await mkUser('Usman Tariq','coordinator@demo.local','0300-4444444','coordinator','coordinator123');
  const admin = await mkUser('Admin User','admin@demo.local','0300-5555555','admin','admin123');
  const profile = await insert('elderly_profiles',{user_id:elderly.id,date_of_birth:'1948-05-12',address:'Bahawalpur, Punjab',assistance_requirements:'Help with shopping, meals and medical visits',emergency_notes:'Diabetes and blood pressure. Family lives nearby.',blood_group:'B+'});
  await insert('family_members',{elderly_id:profile.id,user_id:family.id,name:'Fatima Ahmad',relationship:'Daughter',phone:'0300-2222222',email:'family@demo.local',is_emergency_contact:'true',priority:'1'});
  await insert('family_members',{elderly_id:profile.id,name:'Bilal Ahmad',relationship:'Son',phone:'0300-2223333',email:'bilal@example.local',is_emergency_contact:'true',priority:'2'});
  const caregiver = await insert('caregivers',{user_id:caregiverUser.id,specialization:'Home care and mobility support',availability:'available',status:'approved'});
  await insert('caregivers',{user_id:caregiver2User.id,specialization:'Medication and appointment support',availability:'available',status:'approved'});
  for (const name of ['Meals','Shopping','Medical Visit','Household Support','Companionship','Transport']) await insert('service_categories',{name,description:`${name} assistance`,is_active:'true'});
  const defaultComplaintCategories = [
    ['Caregiver Behavior','Concerns regarding caregiver conduct, respect, or communication'],
    ['Care Service Quality','Concerns about the quality, timeliness, or completeness of care services'],
    ['Medication Assistance','Issues related to medication reminders, records, or assistance'],
    ['Appointment Issues','Scheduling, coordination, or missed appointment concerns'],
    ['Transportation Problems','Delays, cancellations, safety, or accessibility concerns with transport'],
    ['Staff Behavior','Concerns about coordinator, administrative, or support staff conduct'],
    ['Technical Issues','App bugs, login issues, notification errors, or usability problems'],
    ['Other','General complaints not covered by the categories above'],
  ];
  for (const [name,description] of defaultComplaintCategories) await insert('complaint_categories',{name,description,is_active:'true'});
  await insert('escalation_rules',{id:'esc-urgent-5m',name:'Urgent SOS — 5 minute escalation',category:'all',priority:'urgent',unacknowledged_minutes:'5',escalate_to_role:'coordinator',notify_backup_staff:'true',is_active:'true'});
  await insert('escalation_rules',{id:'esc-high-15m',name:'High Priority — 15 minute escalation',category:'all',priority:'high',unacknowledged_minutes:'15',escalate_to_role:'admin',notify_backup_staff:'true',is_active:'true'});
  const req = await insert('assistance_requests',{elderly_id:profile.id,requested_by:elderly.id,category:'Shopping',description:'Please buy weekly groceries and medicines.',priority:'normal',assigned_caregiver_id:caregiver.id,status:'In Progress'});
  await insert('caregiver_tasks',{request_id:req.id,caregiver_id:caregiver.id,elderly_id:profile.id,description:'Buy weekly groceries and medicines.',status:'In Progress',notes:'Shopping list received.'});
  await insert('assistance_requests',{elderly_id:profile.id,requested_by:family.id,category:'Household Support',description:'Help with light house cleaning this week.',priority:'low',status:'Submitted'});
  const med1 = await insert('medications',{elderly_id:profile.id,name:'Diabetes Tablet',dosage:'500 mg, 1 tablet',schedule_time:'08:00',frequency:'Daily after breakfast',start_date:new Date().toISOString().slice(0,10),reminder_status:'active'});
  await insert('medications',{elderly_id:profile.id,name:'Blood Pressure Tablet',dosage:'5 mg, 1 tablet',schedule_time:'20:00',frequency:'Daily at night',start_date:new Date().toISOString().slice(0,10),reminder_status:'active'});
  await insert('medication_records',{medication_id:med1.id,elderly_id:profile.id,status:'taken',recorded_by:elderly.id,recorded_at:now()});
  const apptDate = new Date(Date.now()+86400000*2).toISOString().slice(0,10);
  await insert('appointments',{elderly_id:profile.id,provider:'Dr. Ayesha Clinic',location:'Bahawalpur Medical Centre',appointment_date:apptDate,appointment_time:'10:30',reason:'Monthly diabetes checkup',status:'Booked'});
  await insert('transport_requests',{elderly_id:profile.id,requested_by:elderly.id,destination:'Bahawalpur Medical Centre',pickup_location:'Home, Bahawalpur',travel_date:apptDate,travel_time:'09:45',status:'Submitted',notes:'Wheelchair-friendly vehicle preferred.'});
  for (const u of [elderly,family,caregiverUser,coordinator,admin]) {
    await insert('notification_preferences',{user_id:u.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true',complaint_updates:'true',email_enabled:'false',email_emergency:'true',email_assignments:'true',email_complaints:'true',email_reminders:'false'});
    await insert('notifications',{user_id:u.id,type:'welcome',title:'Welcome to CareConnect',message:'Your Smart Elderly account is ready.',channel:'in-app',status:'unread'});
  }
  await insert('settings',{key:'system_name',value:'CareConnect — Smart Elderly Assistance & Care Management System'});
  await insert('settings',{key:'support_phone',value:'0300-0000000'});
  await insert('audit_logs',{user_id:admin.id,action:'seed',entity_type:'system',details:'Demo data seeded on first run'});
}
