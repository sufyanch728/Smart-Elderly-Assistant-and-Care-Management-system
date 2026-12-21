-- Migration 002: administrative foundation.
-- Adds constraints and indexes for user management and makes audit_logs append-only.
-- Safe to run more than once. Does not delete or rewrite existing data.
-- Run in Supabase Dashboard > SQL Editor (local SQLite mode applies the equivalent automatically).

-- 1. Account status values (suspended accounts are 'inactive').
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'users_status_check') then
    alter table users add constraint users_status_check
      check (status in ('active','inactive','pending_approval')) not valid;
    alter table users validate constraint users_status_check;
  end if;
end $$;

-- 2. One caregiver record and one elderly profile per user; no duplicate family links.
create unique index if not exists uq_caregivers_user on caregivers(user_id);
create unique index if not exists uq_elderly_profiles_user on elderly_profiles(user_id);
create unique index if not exists uq_family_link on family_members(elderly_id, user_id) where user_id is not null;

-- 3. Indexes for user management and audit queries.
create index if not exists idx_users_role on users(role);
create index if not exists idx_users_status on users(status);
create index if not exists idx_users_created on users(created_at);
create index if not exists idx_audit_created on audit_logs(created_at);
create index if not exists idx_audit_user on audit_logs(user_id);
create index if not exists idx_audit_action on audit_logs(action);
create index if not exists idx_audit_entity on audit_logs(entity_type, entity_id);

-- 4. Tamper resistance: audit records can be added but never changed or removed through the
--    application. The backend role loses UPDATE/DELETE/TRUNCATE, and a trigger blocks changes
--    from any role (only a database owner who drops the trigger could bypass it).
revoke update, delete, truncate on audit_logs from service_role, anon, authenticated;

create or replace function prevent_audit_log_change() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_logs is append-only: % is not allowed', tg_op;
end $$;

drop trigger if exists audit_logs_no_update_delete on audit_logs;
create trigger audit_logs_no_update_delete before update or delete on audit_logs
  for each row execute function prevent_audit_log_change();
drop trigger if exists audit_logs_no_truncate on audit_logs;
create trigger audit_logs_no_truncate before truncate on audit_logs
  for each statement execute function prevent_audit_log_change();
