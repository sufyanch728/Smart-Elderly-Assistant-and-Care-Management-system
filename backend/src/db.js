import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';

export const TABLES = {
  users: ['id','name','email','phone','password_hash','role','status','reset_token','token_version','created_at','updated_at'],
  elderly_profiles: ['id','user_id','date_of_birth','address','assistance_requirements','emergency_notes','blood_group','created_at','updated_at'],
  family_members: ['id','elderly_id','user_id','name','relationship','phone','email','is_emergency_contact','priority','created_at','updated_at'],
  caregivers: ['id','user_id','specialization','availability','status','created_at','updated_at'],
  service_categories: ['id','name','description','is_active','created_at','updated_at'],
  assistance_requests: ['id','elderly_id','requested_by','category','description','priority','assigned_caregiver_id','status','created_at','updated_at','completed_at'],
  caregiver_tasks: ['id','request_id','caregiver_id','elderly_id','description','status','notes','created_at','updated_at','completed_at'],
  medications: ['id','elderly_id','name','dosage','schedule_time','frequency','start_date','end_date','reminder_status','created_at','updated_at'],
  medication_records: ['id','medication_id','elderly_id','status','recorded_by','recorded_at','created_at','updated_at'],
  appointments: ['id','elderly_id','provider','location','appointment_date','appointment_time','reason','status','created_at','updated_at'],
  emergency_alerts: ['id','elderly_id','alert_type','description','status','outcome','created_at','updated_at','resolved_at','resolved_by'],
  emergency_notifications: ['id','alert_id','family_member_id','contact_name','phone','priority','delivery_status','created_at','updated_at'],
  transport_requests: ['id','elderly_id','requested_by','destination','pickup_location','travel_date','travel_time','assigned_provider','assigned_caregiver_id','status','notes','created_at','updated_at'],
  notifications: ['id','user_id','type','title','message','channel','status','ref_type','ref_id','created_at','updated_at'],
  notification_preferences: ['id','user_id','request_updates','medication_reminders','appointment_reminders','emergency_alerts','transport_updates','created_at','updated_at'],
  feedback: ['id','request_id','elderly_id','caregiver_id','submitted_by','rating','comments','created_at','updated_at'],
  audit_logs: ['id','user_id','action','entity_type','entity_id','details','created_at','updated_at'],
  settings: ['id','key','value','created_at','updated_at']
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
    CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;`);
}

// Verifies the database is reachable and has the expected schema. Throws an Error with an
// actionable message; used at startup (fail fast) and by /api/health.
export async function checkDatabase() {
  if (!supabase) { sqlite.prepare('SELECT 1').get(); return { mode: DB_MODE, ok: true }; }
  if (String(supabaseKey).startsWith('sb_publishable_')) throw new Error('SUPABASE_SERVICE_ROLE_KEY is a publishable (public) key. Use the secret key (sb_secret_...) from Supabase > Project Settings > API Keys.');
  let result;
  try { result = await supabase.from('users').select('id,token_version').limit(1); }
  catch (e) { throw new Error(`Cannot reach Supabase at ${supabaseUrl}: ${e.message}`); }
  const { error } = result;
  if (!error) return { mode: DB_MODE, ok: true };
  if (error.code === '42501') throw new Error('Supabase denied access to the tables. Run the GRANT statements in database/supabase-schema.sql for service_role.');
  if (error.code === '42703' || /token_version/.test(error.message)) throw new Error('Supabase schema is out of date: column users.token_version is missing. Run database/migrations/001_add_token_version.sql in the Supabase SQL Editor.');
  if (error.code === '42P01' || error.code === 'PGRST205') throw new Error('Supabase tables are missing. Run database/supabase-schema.sql in the Supabase SQL Editor.');
  if (/Invalid API key|JWT|apikey/i.test(error.message)) throw new Error('Supabase rejected SUPABASE_SERVICE_ROLE_KEY. Check that it is this project\'s secret key.');
  throw new Error(`Supabase check failed: ${error.message}`);
}
export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();
const clean = (table, row) => Object.fromEntries(Object.entries(row).filter(([k,v]) => TABLES[table].includes(k) && v !== undefined).map(([k,v]) => [k, v === null ? null : String(v)]));

export async function all(table, filters = {}) {
  if (supabase) {
    let q = supabase.from(table).select('*').order('created_at', { ascending: false });
    for (const [k,v] of Object.entries(filters)) q = q.eq(k, v);
    const { data, error } = await q; if (error) throw new Error(error.message); return data || [];
  }
  const keys = Object.keys(filters);
  const where = keys.length ? ` WHERE ${keys.map(k => `${k}=?`).join(' AND ')}` : '';
  return sqlite.prepare(`SELECT * FROM ${table}${where} ORDER BY created_at DESC`).all(...keys.map(k => String(filters[k])));
}
export async function get(table, id) { const rows = await all(table, { id }); return rows[0] || null; }
export async function one(table, filters) { const rows = await all(table, filters); return rows[0] || null; }
export async function insert(table, row) {
  const data = clean(table, { id: uid(), created_at: now(), updated_at: now(), ...row });
  if (supabase) { const { data: out, error } = await supabase.from(table).insert(data).select().single(); if (error) throw new Error(error.message); return out; }
  const cols = Object.keys(data);
  sqlite.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).run(...cols.map(c => data[c]));
  return get(table, data.id);
}
export async function update(table, id, row) {
  const data = clean(table, { ...row, updated_at: now() }); delete data.id;
  if (supabase) { const { data: out, error } = await supabase.from(table).update(data).eq('id', id).select().single(); if (error) throw new Error(error.message); return out; }
  const cols = Object.keys(data);
  sqlite.prepare(`UPDATE ${table} SET ${cols.map(c=>`${c}=?`).join(',')} WHERE id=?`).run(...cols.map(c=>data[c]), id);
  return get(table, id);
}
export async function remove(table, id) {
  if (supabase) { const { error } = await supabase.from(table).delete().eq('id', id); if (error) throw new Error(error.message); return true; }
  sqlite.prepare(`DELETE FROM ${table} WHERE id=?`).run(id); return true;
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
    await insert('notification_preferences',{user_id:u.id,request_updates:'true',medication_reminders:'true',appointment_reminders:'true',emergency_alerts:'true',transport_updates:'true'});
    await insert('notifications',{user_id:u.id,type:'welcome',title:'Welcome to CareConnect',message:'Your Smart Elderly account is ready.',channel:'in-app',status:'unread'});
  }
  await insert('settings',{key:'system_name',value:'CareConnect — Smart Elderly Assistance & Care Management System'});
  await insert('settings',{key:'support_phone',value:'0300-0000000'});
  await insert('audit_logs',{user_id:admin.id,action:'seed',entity_type:'system',details:'Demo data seeded on first run'});
}
