-- Rollback for Migration 006: Analytics & Reporting History
-- WARNING: Permanently drops report_exports history table and added indexes.
-- Do NOT run against live Supabase without explicit approval and a backup.

drop table if exists report_exports;

drop index if exists idx_requests_created;
drop index if exists idx_requests_category;
drop index if exists idx_requests_priority;
drop index if exists idx_tasks_status;
drop index if exists idx_tasks_created;
drop index if exists idx_med_records_elderly_date;
drop index if exists idx_appts_date_status;
drop index if exists idx_transport_status_date;
