-- Rollback for Migration 003 (DATABASE rollback — separate from application rollback).
-- STATUS: REFERENCE ONLY — DO NOT EXECUTE unless reverting the schema itself.
--
-- Application rollback (preferred first step):
--   Set AUTH_MODE=legacy and restart Express. Migration 003 is purely additive and safe
--   to leave in place while running AUTH_MODE=legacy.
--
-- Database rollback preconditions:
--   1. Confirm application is stopped or running AUTH_MODE=legacy.
--   2. Confirm zero active rows rely solely on Supabase Auth (check count where password_hash is null).
--      If any user exists with password_hash IS NULL, do NOT restore NOT NULL until those users
--      are handled (set placeholder/reset or migrate back) to avoid failing the constraint.
--   3. Take a database backup/snapshot before executing.
--   4. Note: This rollback does NOT delete records from auth.users (handle auth.users separately
--      if desired, and only after verifying no external systems reference them).

drop index if exists uq_users_auth_user_id;
drop index if exists uq_users_email_lower;

alter table users drop constraint if exists users_auth_provider_check;

alter table users drop column if exists email_verified_at;
alter table users drop column if exists auth_provider;
alter table users drop column if exists auth_user_id;

-- Only run the line below if `select count(*) from users where password_hash is null;` equals 0:
-- alter table users alter column password_hash set not null;
