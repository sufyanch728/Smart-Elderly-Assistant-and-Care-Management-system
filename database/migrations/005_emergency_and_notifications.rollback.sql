-- Rollback for Migration 005: Emergency Response & Advanced Notification System
-- WARNING: Permanently drops Stage F tables and removes additive columns.
-- Do NOT run against live Supabase without explicit approval and a verified backup.

drop table if exists notification_deliveries;
drop table if exists escalation_logs;
drop table if exists escalation_rules;
drop table if exists emergency_assignments;
drop table if exists emergency_events;

drop index if exists idx_notifications_dedupe;
drop index if exists idx_notifications_priority;
drop index if exists uq_emergency_reference_code;
drop index if exists idx_emergency_alerts_assigned_cg;
drop index if exists idx_emergency_alerts_priority;
drop index if exists idx_emergency_alerts_category;
drop index if exists idx_emergency_alerts_created;

alter table emergency_alerts drop column if exists reference_code;
alter table emergency_alerts drop column if exists reported_by;
alter table emergency_alerts drop column if exists category;
alter table emergency_alerts drop column if exists priority;
alter table emergency_alerts drop column if exists location_text;
alter table emergency_alerts drop column if exists location_lat;
alter table emergency_alerts drop column if exists location_lng;
alter table emergency_alerts drop column if exists location_shared;
alter table emergency_alerts drop column if exists assigned_caregiver_id;
alter table emergency_alerts drop column if exists acknowledged_at;
alter table emergency_alerts drop column if exists acknowledged_by;
alter table emergency_alerts drop column if exists assigned_at;
alter table emergency_alerts drop column if exists assigned_by;
alter table emergency_alerts drop column if exists responding_at;
alter table emergency_alerts drop column if exists arrived_at;
alter table emergency_alerts drop column if exists closed_at;
alter table emergency_alerts drop column if exists closed_by;
alter table emergency_alerts drop column if exists resolution_summary;
alter table emergency_alerts drop column if exists escalated;
alter table emergency_alerts drop column if exists escalation_level;
alter table emergency_alerts drop column if exists last_escalated_at;

alter table notifications drop column if exists priority;
alter table notifications drop column if exists delivery_status;
alter table notifications drop column if exists dedupe_key;
alter table notifications drop column if exists retry_count;
alter table notifications drop column if exists last_error;
alter table notifications drop column if exists sent_at;
alter table notifications drop column if exists read_at;

alter table notification_preferences drop column if exists complaint_updates;
alter table notification_preferences drop column if exists email_enabled;
alter table notification_preferences drop column if exists email_emergency;
alter table notification_preferences drop column if exists email_assignments;
alter table notification_preferences drop column if exists email_complaints;
alter table notification_preferences drop column if exists email_reminders;
