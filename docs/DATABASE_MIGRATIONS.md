# Database Migration Guide

All PostgreSQL migrations live in `database/migrations/` and are written to be **idempotent** and **non-destructive**.

> **Safety Rule:** Never run migrations against live Supabase without taking a verified backup and obtaining explicit approval.

## Execution Order
1. `database/supabase-schema.sql` — Base schema (18 tables, RLS enabled with no public policies, `service_role` grants).
2. `database/migrations/001_add_token_version.sql` — Adds `users.token_version` for session revocation.
3. `database/migrations/002_admin_foundation.sql` — Adds user status checks, unique constraints, indexes, and append-only triggers on `audit_logs`.
4. `database/migrations/003_supabase_auth_link.sql` — Adds `auth_user_id`, `auth_provider`, `email_verified_at` for Supabase Auth. *(Rollback: `003_supabase_auth_link.rollback.sql`)*
5. `database/migrations/004_complaints.sql` — Stage E Complaint Management tables (`complaint_categories`, `complaints`, `complaint_activities`). *(Rollback: `004_complaints.rollback.sql`)*
6. `database/migrations/005_emergency_and_notifications.sql` — **Stage F** additive columns on `emergency_alerts`, `notifications`, `notification_preferences`, plus new tables `emergency_events`, `emergency_assignments`, `escalation_rules`, `escalation_logs`, `notification_deliveries`. *(Rollback: `005_emergency_and_notifications.rollback.sql`)*
7. `database/migrations/006_reports_history.sql` — **Stage G** `report_exports` table plus analytics date-range/status performance indexes. *(Rollback: `006_reports_history.rollback.sql`)*

8. `database/migrations/007_performance_indexes.sql` — Additive indexes for hot API lookups (family access checks, notification de-duplication, per-medication last record, caregiver/elderly trip and task lists). No table, column or data changes. *(Rollback: `007_performance_indexes.rollback.sql`)*
9. `database/migrations/008_profile_pictures.sql` — Adds nullable `users.avatar_path` (private Storage object path only). Also create the **private** Storage bucket `avatars` (Storage → New bucket, Public OFF, no policies needed: only the backend service role reads/writes it). Run this **before** deploying the profile-picture code, otherwise every user query fails on the missing column. *(Rollback: `008_profile_pictures.rollback.sql`)*

## How to Apply (After Approval)
1. Take a Supabase database backup (see `docs/BACKUP_AND_RESTORATION.md`).
2. Open **Supabase Dashboard → SQL Editor**.
3. Run each pending migration file in exact numeric order.
4. Verify table existence, RLS enabled (`alter table ... enable row level security`), and zero unintended public policies.
5. Run `npm run test:supabase` (read-only verification) to confirm `anon`/`authenticated` keys are denied on every table.

## Local SQLite Mode
Local development and automated test suites automatically create and migrate the equivalent schema inside `SQLITE_PATH` (`backend/data/smart-elderly.db` by default).
