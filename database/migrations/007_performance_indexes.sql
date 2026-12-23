-- Migration 007: performance indexes (additive, idempotent, non-destructive).
-- Adds indexes for lookups the API runs on hot paths. No tables, columns, constraints or data change.
--
--   family_members(user_id)                  access check for every family-role request
--   notifications(dedupe_key)                duplicate check on each deduplicated notification
--                                            (the existing (user_id, dedupe_key) index cannot serve it)
--   notifications(ref_type, ref_id)          complaint notification de-duplication
--   medication_records(medication_id, created_at)  "last record" per medication
--   assistance_requests(assigned_caregiver_id)     caregiver's request list
--   caregiver_tasks(request_id)              task lookup on assign / cancel
--   caregiver_tasks(elderly_id)              caregiver access scope, assigned-caregiver lookups
--   transport_requests(elderly_id)           elderly/family trip lists
--   transport_requests(assigned_caregiver_id)  caregiver trip list and access scope
--
-- Plain CREATE INDEX briefly blocks writes to each table while it builds; at this application's
-- table sizes that takes well under a second. Run in the Supabase SQL Editor after a backup.
-- Rollback: 007_performance_indexes.rollback.sql

create index if not exists idx_family_members_user on family_members(user_id);
create index if not exists idx_notifications_dedupe_key on notifications(dedupe_key);
create index if not exists idx_notifications_ref on notifications(ref_type, ref_id);
create index if not exists idx_med_records_medication on medication_records(medication_id, created_at);
create index if not exists idx_requests_assigned_cg on assistance_requests(assigned_caregiver_id);
create index if not exists idx_tasks_request on caregiver_tasks(request_id);
create index if not exists idx_tasks_elderly on caregiver_tasks(elderly_id);
create index if not exists idx_transport_elderly on transport_requests(elderly_id);
create index if not exists idx_transport_assigned_cg on transport_requests(assigned_caregiver_id);
