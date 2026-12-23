-- Rollback for Migration 004: Complaint Management System
-- WARNING: Permanently drops complaint tables and their data.
-- Do NOT run against live Supabase without explicit approval and a backup.

drop table if exists complaint_activities;
drop table if exists complaints;
drop table if exists complaint_categories;
