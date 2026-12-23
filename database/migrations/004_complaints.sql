-- Migration 004: Complaint Management System
-- DO NOT run against live Supabase without explicit approval.
-- Safe to run more than once. Does not alter or delete existing data.
-- Run in Supabase Dashboard > SQL Editor (local SQLite mode applies the equivalent automatically).

create table if not exists complaint_categories (
  id text primary key,
  name text unique not null,
  description text,
  is_active text not null default 'true',
  created_at text,
  updated_at text
);

create table if not exists complaints (
  id text primary key,
  complaint_reference text unique not null,
  submitted_by text not null references users(id),
  elderly_profile_id text not null references elderly_profiles(id),
  category text not null,
  subject text not null,
  description text not null,
  related_request_id text references assistance_requests(id),
  related_appointment_id text references appointments(id),
  status text not null default 'Submitted' check (status in ('Submitted','Under Review','In Progress','Resolved','Closed','Rejected')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  assigned_to text references users(id),
  resolution_summary text,
  resolved_at text,
  created_at text,
  updated_at text
);

create table if not exists complaint_activities (
  id text primary key,
  complaint_id text not null references complaints(id) on delete cascade,
  actor_id text references users(id),
  activity_type text not null,
  is_internal text not null default 'false' check (is_internal in ('true','false')),
  previous_status text,
  new_status text,
  message text not null,
  created_at text,
  updated_at text
);

-- Indexes for fast role-scoped listing, search, filtering, and analytics
create index if not exists idx_complaints_reference on complaints(complaint_reference);
create index if not exists idx_complaints_submitted_by on complaints(submitted_by);
create index if not exists idx_complaints_elderly on complaints(elderly_profile_id);
create index if not exists idx_complaints_status on complaints(status);
create index if not exists idx_complaints_category on complaints(category);
create index if not exists idx_complaints_priority on complaints(priority);
create index if not exists idx_complaints_assigned_to on complaints(assigned_to);
create index if not exists idx_complaints_created on complaints(created_at);
create index if not exists idx_complaint_activities_complaint on complaint_activities(complaint_id, created_at);
create index if not exists idx_complaint_activities_internal on complaint_activities(complaint_id, is_internal);

-- Row Level Security: enabled with NO public policies.
-- anon/authenticated browser clients cannot read or write directly.
-- The Express backend uses service_role and enforces strict JWT, role, ownership,
-- and internal-note privacy checks on every endpoint.
alter table complaint_categories enable row level security;
alter table complaints enable row level security;
alter table complaint_activities enable row level security;

grant all on table complaint_categories to service_role;
grant all on table complaints to service_role;
grant all on table complaint_activities to service_role;

-- Seed default complaint categories (idempotent)
insert into complaint_categories (id, name, description, is_active, created_at, updated_at) values
  ('ccat-caregiver-behavior', 'Caregiver Behavior', 'Concerns regarding caregiver conduct, respect, or communication', 'true', now()::text, now()::text),
  ('ccat-care-quality', 'Care Service Quality', 'Concerns about the quality, timeliness, or completeness of care services', 'true', now()::text, now()::text),
  ('ccat-medication', 'Medication Assistance', 'Issues related to medication reminders, records, or assistance', 'true', now()::text, now()::text),
  ('ccat-appointment', 'Appointment Issues', 'Scheduling, coordination, or missed appointment concerns', 'true', now()::text, now()::text),
  ('ccat-transport', 'Transportation Problems', 'Delays, cancellations, safety, or accessibility concerns with transport', 'true', now()::text, now()::text),
  ('ccat-staff-behavior', 'Staff Behavior', 'Concerns about coordinator, administrative, or support staff conduct', 'true', now()::text, now()::text),
  ('ccat-technical', 'Technical Issues', 'App bugs, login issues, notification errors, or usability problems', 'true', now()::text, now()::text),
  ('ccat-other', 'Other', 'General complaints not covered by the categories above', 'true', now()::text, now()::text)
on conflict (id) do nothing;
