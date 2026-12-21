-- Migration 001: session revocation support.
-- Adds users.token_version. Every login token carries the user's current token_version;
-- the backend increments it on logout, password reset, role change and deactivation,
-- which immediately invalidates all of that user's existing sessions.
-- Safe to run more than once. Does not delete or change existing data.
-- Run in Supabase Dashboard > SQL Editor (local SQLite mode adds the column automatically).

alter table users add column if not exists token_version text not null default '0';
