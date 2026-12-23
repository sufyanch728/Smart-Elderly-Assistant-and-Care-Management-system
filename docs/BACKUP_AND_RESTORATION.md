# Backup and Restoration Guide

## Supabase PostgreSQL Backups
1. **Automated backups:** Enable daily automated backups (or Point-in-Time Recovery) in Supabase Dashboard → Project Settings → Database → Backups.
2. **Pre-migration manual dump (recommended before every migration):**
   ```bash
   pg_dump "$SUPABASE_DB_CONNECTION_STRING" \
     --format=custom \
     --no-owner \
     --no-privileges \
     -f "careconnect-backup-$(date +%Y%m%d-%H%M).dump"
   ```
   Store encrypted backups outside the repository (never commit `.dump` or `.sql` exports with user data).

## Restoring a PostgreSQL Backup
1. Stop or place the API in maintenance mode to prevent writes during restore.
2. Restore into a **staging database first** to verify row counts, constraints, and RLS policies:
   ```bash
   pg_restore --clean --if-exists --no-owner --no-privileges \
     -d "$TARGET_DB_CONNECTION_STRING" careconnect-backup-YYYYMMDD-HHMM.dump
   ```
3. Verify:
   - Row counts across `users`, `elderly_profiles`, `assistance_requests`, `emergency_alerts`, `complaints`, `audit_logs`.
   - Append-only triggers exist on `audit_logs`.
   - RLS is enabled on all tables with no public policies.
4. Update `SUPABASE_URL` / credentials only after verification passes.

## Local SQLite Backups
Stop the backend, then copy `backend/data/smart-elderly.db` to a timestamped backup location. To restore, stop the backend and copy the backup file back into `backend/data/smart-elderly.db`.

## Verification Checklist
- Run `GET /api/health` and confirm `database_connected: true`.
- Confirm audit log entries remain intact and immutable.
- Never run rollback scripts (`*.rollback.sql`) in production without an approved change plan and verified backup.
