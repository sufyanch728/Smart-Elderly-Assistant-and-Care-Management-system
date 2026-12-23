-- Migration 008: Profile pictures (private avatar storage path on users).
-- STATUS: REVIEW ONLY — DO NOT EXECUTE UNTIL APPROVED.
--
-- Scope & guarantees:
--   - Purely additive and idempotent (safe to re-run).
--   - Adds nullable users.avatar_path storing ONLY the private Supabase Storage object path
--     (bucket: `avatars`, accessed exclusively from the Express backend via service_role).
--   - Never stores public URLs, base64 payloads, or credentials in the database.
--   - Does NOT change existing rows, foreign keys, audit_logs, or RLS policies.
--
-- Companion rollback SQL:
--   See database/migrations/008_profile_pictures.rollback.sql

alter table users
  add column if not exists avatar_path text;
