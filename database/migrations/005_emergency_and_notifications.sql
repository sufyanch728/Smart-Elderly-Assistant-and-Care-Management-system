-- Migration 005: Stage F — Emergency Response & Advanced Notification System
-- DO NOT run against live Supabase without explicit approval.
-- Safe to run more than once (idempotent). Preserves all existing tables and rows.
-- Local SQLite mode applies the equivalent columns, tables, and indexes automatically.

-- 1. Extend emergency_alerts with response workflow, reference code, category, priority,
--    optional location sharing, assignment, acknowledgement, escalation, and closure fields.
alter table emergency_alerts add column if not exists reference_code text;
alter table emergency_alerts add column if not exists reported_by text references users(id);
alter table emergency_alerts add column if not exists category text default 'SOS';
alter table emergency_alerts add column if not exists priority text default 'urgent';
alter table emergency_alerts add column if not exists location_text text;
alter table emergency_alerts add column if not exists location_lat text;
alter table emergency_alerts add column if not exists location_lng text;
alter table emergency_alerts add column if not exists location_shared text default 'false';
alter table emergency_alerts add column if not exists assigned_caregiver_id text references caregivers(id);
alter table emergency_alerts add column if not exists acknowledged_at text;
alter table emergency_alerts add column if not exists acknowledged_by text references users(id);
alter table emergency_alerts add column if not exists assigned_at text;
alter table emergency_alerts add column if not exists assigned_by text references users(id);
alter table emergency_alerts add column if not exists responding_at text;
alter table emergency_alerts add column if not exists arrived_at text;
alter table emergency_alerts add column if not exists closed_at text;
alter table emergency_alerts add column if not exists closed_by text references users(id);
alter table emergency_alerts add column if not exists resolution_summary text;
alter table emergency_alerts add column if not exists escalated text default 'false';
alter table emergency_alerts add column if not exists escalation_level text default '0';
alter table emergency_alerts add column if not exists last_escalated_at text;

create unique index if not exists uq_emergency_reference_code
  on emergency_alerts(reference_code) where reference_code is not null;
create index if not exists idx_emergency_alerts_assigned_cg on emergency_alerts(assigned_caregiver_id);
create index if not exists idx_emergency_alerts_priority on emergency_alerts(priority);
create index if not exists idx_emergency_alerts_category on emergency_alerts(category);
create index if not exists idx_emergency_alerts_created on emergency_alerts(created_at);

-- 2. Chronological emergency response timeline
create table if not exists emergency_events (
  id text primary key,
  alert_id text not null references emergency_alerts(id) on delete cascade,
  actor_id text references users(id),
  event_type text not null,
  previous_status text,
  new_status text,
  caregiver_id text references caregivers(id),
  message text not null,
  metadata text,
  created_at text,
  updated_at text
);
create index if not exists idx_emergency_events_alert on emergency_events(alert_id, created_at);

-- 3. Caregiver assignment history (supports accept/decline with reason and reassignment)
create table if not exists emergency_assignments (
  id text primary key,
  alert_id text not null references emergency_alerts(id) on delete cascade,
  caregiver_id text not null references caregivers(id),
  assigned_by text references users(id),
  status text not null default 'Pending' check (status in ('Pending','Accepted','Declined','Reassigned','Completed')),
  decline_reason text,
  responded_at text,
  arrived_at text,
  completed_at text,
  created_at text,
  updated_at text
);
create index if not exists idx_emergency_assignments_alert on emergency_assignments(alert_id, created_at);
create index if not exists idx_emergency_assignments_cg on emergency_assignments(caregiver_id, status);

-- 4. Configurable emergency escalation rules
create table if not exists escalation_rules (
  id text primary key,
  name text not null,
  category text default 'all',
  priority text default 'all',
  unacknowledged_minutes text not null default '10',
  escalate_to_role text not null default 'coordinator',
  notify_backup_staff text not null default 'true',
  is_active text not null default 'true',
  created_at text,
  updated_at text
);

-- 5. Escalation attempt log
create table if not exists escalation_logs (
  id text primary key,
  alert_id text not null references emergency_alerts(id) on delete cascade,
  rule_id text references escalation_rules(id),
  escalation_level text not null default '1',
  target_role text not null,
  notified_count text not null default '0',
  status text not null,
  message text not null,
  created_at text,
  updated_at text
);
create index if not exists idx_escalation_logs_alert on escalation_logs(alert_id, created_at);

-- 6. Extend notifications & notification_preferences for delivery tracking, priority, dedupe, and email prefs
alter table notifications add column if not exists priority text default 'normal';
alter table notifications add column if not exists delivery_status text default 'delivered';
alter table notifications add column if not exists dedupe_key text;
alter table notifications add column if not exists retry_count text default '0';
alter table notifications add column if not exists last_error text;
alter table notifications add column if not exists sent_at text;
alter table notifications add column if not exists read_at text;
create index if not exists idx_notifications_dedupe on notifications(user_id, dedupe_key);
create index if not exists idx_notifications_priority on notifications(priority);

alter table notification_preferences add column if not exists complaint_updates text default 'true';
alter table notification_preferences add column if not exists email_enabled text default 'false';
alter table notification_preferences add column if not exists email_emergency text default 'true';
alter table notification_preferences add column if not exists email_assignments text default 'true';
alter table notification_preferences add column if not exists email_complaints text default 'true';
alter table notification_preferences add column if not exists email_reminders text default 'false';

-- 7. Notification delivery tracking, retry history, and failure logging
create table if not exists notification_deliveries (
  id text primary key,
  notification_id text references notifications(id) on delete set null,
  user_id text references users(id),
  channel text not null check (channel in ('in-app','email')),
  provider text not null,
  recipient text,
  priority text default 'normal',
  status text not null check (status in ('queued','sent','accepted_by_provider','delivered','failed','skipped')),
  attempts text not null default '0',
  max_attempts text not null default '3',
  dedupe_key text,
  provider_message_id text,
  error_message text,
  last_attempt_at text,
  created_at text,
  updated_at text
);
create index if not exists idx_notif_deliveries_status on notification_deliveries(status, channel);
create index if not exists idx_notif_deliveries_user on notification_deliveries(user_id, created_at);
create index if not exists idx_notif_deliveries_dedupe on notification_deliveries(dedupe_key, channel, user_id);

-- 8. Row Level Security (enabled with NO public policies; backend enforces RBAC/ownership)
alter table emergency_events enable row level security;
alter table emergency_assignments enable row level security;
alter table escalation_rules enable row level security;
alter table escalation_logs enable row level security;
alter table notification_deliveries enable row level security;

grant all on table emergency_events to service_role;
grant all on table emergency_assignments to service_role;
grant all on table escalation_rules to service_role;
grant all on table escalation_logs to service_role;
grant all on table notification_deliveries to service_role;

-- 9. Seed default escalation rules (idempotent)
insert into escalation_rules (id, name, category, priority, unacknowledged_minutes, escalate_to_role, notify_backup_staff, is_active, created_at, updated_at) values
  ('esc-urgent-5m', 'Urgent SOS — 5 minute escalation', 'all', 'urgent', '5', 'coordinator', 'true', 'true', now()::text, now()::text),
  ('esc-high-15m', 'High Priority — 15 minute escalation', 'all', 'high', '15', 'admin', 'true', 'true', now()::text, now()::text)
on conflict (id) do nothing;
