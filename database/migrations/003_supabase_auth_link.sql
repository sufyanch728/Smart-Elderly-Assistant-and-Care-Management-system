-- Migration 003: Link public.users to Supabase Auth (auth.users).
-- STATUS: REVIEW ONLY — DO NOT EXECUTE UNTIL APPROVED.
--
-- Scope & guarantees:
--   - Purely additive and idempotent (safe to re-run).
--   - Preserves public.users.id (text), all existing foreign keys, soft references,
--     append-only audit_logs, and all business records.
--   - Does NOT drop or modify password_hash data or reset_token (kept for AUTH_MODE=legacy rollback).
--   - Does NOT mark any existing user email as verified (email_verified_at stays NULL until
--     inbox ownership is established via 6-digit email OTP verification or recovery).
--   - Does NOT change any Row Level Security policies or anon/authenticated grants.
--
-- Companion rollback SQL (database rollback, separate from AUTH_MODE=legacy app rollback):
--   See database/migrations/003_supabase_auth_link.rollback.sql

-- 1. Nullable UUID link to Supabase Auth. ON DELETE SET NULL keeps app history & audit_logs intact.
alter table users
  add column if not exists auth_user_id uuid references auth.users(id) on delete set null;

-- 2. Enforce 1:1 mapping for linked rows while allowing unlinked NULL rows during transition.
create unique index if not exists uq_users_auth_user_id
  on users(auth_user_id)
  where auth_user_id is not null;

-- 3. Case-insensitive, trimmed email uniqueness to prevent duplicate identities.
--    Pre-flight check verified 0 duplicates, 0 uppercase chars, and 0 trimmed mismatches.
create unique index if not exists uq_users_email_lower
  on users(lower(btrim(email)));

-- 4. Allow new Supabase Auth accounts to be stored without a local bcrypt password hash.
--    Existing password_hash values are untouched until post-cutover cleanup (Migration 004).
alter table users
  alter column password_hash drop not null;

-- 5. Track which auth lifecycle currently owns the account ('legacy' or 'supabase').
alter table users
  add column if not exists auth_provider text not null default 'legacy';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'users_auth_provider_check') then
    alter table users add constraint users_auth_provider_check
      check (auth_provider in ('legacy', 'supabase')) not valid;
    alter table users validate constraint users_auth_provider_check;
  end if;
end $$;

-- 6. Mirror of verified-email timestamp. Always NULL until OTP inbox ownership is proven.
alter table users
  add column if not exists email_verified_at text;

-- 7. Keep RLS unchanged: enabled on all 18 tables, zero public policies, zero anon/authenticated grants.
