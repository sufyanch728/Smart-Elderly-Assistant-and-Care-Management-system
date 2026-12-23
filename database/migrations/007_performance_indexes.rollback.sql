-- Rollback for migration 007: drops only the indexes it added. No data is affected.
drop index if exists idx_family_members_user;
drop index if exists idx_notifications_dedupe_key;
drop index if exists idx_notifications_ref;
drop index if exists idx_med_records_medication;
drop index if exists idx_requests_assigned_cg;
drop index if exists idx_tasks_request;
drop index if exists idx_tasks_elderly;
drop index if exists idx_transport_elderly;
drop index if exists idx_transport_assigned_cg;
