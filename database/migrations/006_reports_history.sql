-- Migration 006: Stage G — Analytics & Advanced Reporting History + Performance Indexes
-- DO NOT run against live Supabase without explicit approval.
-- Safe to run more than once (idempotent). Does not alter or delete existing records.
-- Local SQLite mode applies the equivalent automatically.

create table if not exists report_exports (
  id text primary key,
  generated_by text not null references users(id),
  report_type text not null,
  format text not null check (format in ('csv','pdf','xlsx')),
  filters_json text,
  record_count text not null default '0',
  file_name text not null,
  access_scope text not null,
  created_at text,
  updated_at text
);

create index if not exists idx_report_exports_generated_by on report_exports(generated_by);
create index if not exists idx_report_exports_type on report_exports(report_type);
create index if not exists idx_report_exports_created on report_exports(created_at);

-- Additional analytics & date-range query indexes
create index if not exists idx_requests_created on assistance_requests(created_at);
create index if not exists idx_requests_category on assistance_requests(category);
create index if not exists idx_requests_priority on assistance_requests(priority);
create index if not exists idx_tasks_status on caregiver_tasks(status);
create index if not exists idx_tasks_created on caregiver_tasks(created_at);
create index if not exists idx_med_records_elderly_date on medication_records(elderly_id, recorded_at);
create index if not exists idx_appts_date_status on appointments(appointment_date, status);
create index if not exists idx_transport_status_date on transport_requests(status, travel_date);

-- Row Level Security: enabled with NO public policies.
alter table report_exports enable row level security;
grant all on table report_exports to service_role;
