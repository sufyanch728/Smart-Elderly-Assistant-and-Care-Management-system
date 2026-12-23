-- Rollback for Migration 008: Profile pictures.
-- WARNING: Permanently drops users.avatar_path. Files in the private Supabase Storage
-- bucket `avatars` are NOT automatically removed by this SQL.
-- Do NOT run against live Supabase without explicit approval and a backup.

alter table users
  drop column if exists avatar_path;
