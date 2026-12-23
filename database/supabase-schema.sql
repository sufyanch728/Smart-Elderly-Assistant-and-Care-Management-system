-- Smart Elderly Assistance & Care Management System — Supabase (PostgreSQL) schema
-- Run this once in Supabase Dashboard > SQL Editor, then run every file in database/migrations/ in order.
-- The Express backend is the only client. Keep SUPABASE_SERVICE_ROLE_KEY server-side only.
-- IDs/timestamps are text so the same code works in local demo mode and Supabase mode.

create extension if not exists pgcrypto;

create table if not exists users (id text primary key, name text not null,email text unique not null,phone text,password_hash text not null,role text not null check(role in ('elderly','family','caregiver','coordinator','admin')),status text not null default 'active',reset_token text,token_version text not null default '0',avatar_path text, created_at text, updated_at text);
create table if not exists elderly_profiles (id text primary key, user_id text references users(id),date_of_birth text,address text,assistance_requirements text,emergency_notes text,blood_group text, created_at text, updated_at text);
create table if not exists family_members (id text primary key, elderly_id text references elderly_profiles(id),user_id text references users(id),name text,relationship text,phone text,email text,is_emergency_contact text,priority text, created_at text, updated_at text);
create table if not exists caregivers (id text primary key, user_id text references users(id),specialization text,availability text,status text, created_at text, updated_at text);
create table if not exists service_categories (id text primary key, name text,description text,is_active text, created_at text, updated_at text);
create table if not exists assistance_requests (id text primary key, elderly_id text references elderly_profiles(id),requested_by text references users(id),category text,description text,priority text,assigned_caregiver_id text references caregivers(id),status text,completed_at text, created_at text, updated_at text);
create table if not exists caregiver_tasks (id text primary key, request_id text references assistance_requests(id),caregiver_id text references caregivers(id),elderly_id text references elderly_profiles(id),description text,status text,notes text,completed_at text, created_at text, updated_at text);
create table if not exists medications (id text primary key, elderly_id text references elderly_profiles(id),name text,dosage text,schedule_time text,frequency text,start_date text,end_date text,reminder_status text, created_at text, updated_at text);
create table if not exists medication_records (id text primary key, medication_id text references medications(id),elderly_id text references elderly_profiles(id),status text,recorded_by text,recorded_at text, created_at text, updated_at text);
create table if not exists appointments (id text primary key, elderly_id text references elderly_profiles(id),provider text,location text,appointment_date text,appointment_time text,reason text,status text, created_at text, updated_at text);
create table if not exists emergency_alerts (id text primary key, elderly_id text references elderly_profiles(id),alert_type text,description text,status text,outcome text,resolved_at text,resolved_by text, created_at text, updated_at text);
create table if not exists emergency_notifications (id text primary key, alert_id text references emergency_alerts(id),family_member_id text,contact_name text,phone text,priority text,delivery_status text, created_at text, updated_at text);
create table if not exists transport_requests (id text primary key, elderly_id text references elderly_profiles(id),requested_by text,destination text,pickup_location text,travel_date text,travel_time text,assigned_provider text,assigned_caregiver_id text,status text,notes text, created_at text, updated_at text);
create table if not exists notifications (id text primary key, user_id text references users(id),type text,title text,message text,channel text,status text,ref_type text,ref_id text, created_at text, updated_at text);
create table if not exists notification_preferences (id text primary key, user_id text references users(id),request_updates text,medication_reminders text,appointment_reminders text,emergency_alerts text,transport_updates text, created_at text, updated_at text);
create table if not exists feedback (id text primary key, request_id text references assistance_requests(id),elderly_id text,caregiver_id text,submitted_by text,rating text,comments text, created_at text, updated_at text);
create table if not exists audit_logs (id text primary key, user_id text,action text,entity_type text,entity_id text,details text, created_at text, updated_at text);
create table if not exists settings (id text primary key, key text unique,value text, created_at text, updated_at text);

create index if not exists idx_requests_elderly on assistance_requests(elderly_id);
create index if not exists idx_requests_status on assistance_requests(status);
create index if not exists idx_tasks_caregiver on caregiver_tasks(caregiver_id);
create index if not exists idx_meds_elderly on medications(elderly_id);
create index if not exists idx_appts_elderly on appointments(elderly_id);
create index if not exists idx_alerts_status on emergency_alerts(status);
create index if not exists idx_notifications_user on notifications(user_id,status);
create index if not exists idx_family_elderly on family_members(elderly_id,priority);

-- Row Level Security: enable on every table. No public policies are created,
-- so anon/authenticated browser clients cannot read/write directly.
-- The backend service-role key bypasses RLS and enforces JWT + role checks in Express.
alter table users enable row level security;
alter table elderly_profiles enable row level security;
alter table family_members enable row level security;
alter table caregivers enable row level security;
alter table service_categories enable row level security;
alter table assistance_requests enable row level security;
alter table caregiver_tasks enable row level security;
alter table medications enable row level security;
alter table medication_records enable row level security;
alter table appointments enable row level security;
alter table emergency_alerts enable row level security;
alter table emergency_notifications enable row level security;
alter table transport_requests enable row level security;
alter table notifications enable row level security;
alter table notification_preferences enable row level security;
alter table feedback enable row level security;
alter table audit_logs enable row level security;
alter table settings enable row level security;

-- Let the backend's secret (service_role) key use the tables. Newer Supabase
-- projects do not grant API roles access to new tables automatically.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;

-- Seed data: do not insert demo passwords by hand. Start the backend once with
-- SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set; it seeds demo users/data
-- with bcrypt-hashed passwords if the users table is empty.
insert into service_categories (id,name,description,is_active,created_at,updated_at) values
('cat-meals','Meals','Meals assistance','true',now()::text,now()::text),
('cat-shopping','Shopping','Shopping assistance','true',now()::text,now()::text),
('cat-medical','Medical Visit','Medical visit assistance','true',now()::text,now()::text),
('cat-household','Household Support','Household support assistance','true',now()::text,now()::text)
on conflict (id) do nothing;
