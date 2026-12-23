# Troubleshooting Guide

## Server Fails to Start
- **`JWT_SECRET must be a random string of at least 32 characters`**
  Generate a secret with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` and set it in `backend/.env`.
- **`AUTH_MODE=local is strictly forbidden in production`**
  Use `AUTH_MODE=supabase` (with `SUPABASE_PUBLISHABLE_KEY`) when `NODE_ENV=production`.
- **`Supabase schema is out of date`**
  Review and apply the missing file in `database/migrations/` in numeric order (after backing up the database).
- **`SUPABASE_SERVICE_ROLE_KEY is a publishable key`**
  Copy the **secret** key (`sb_secret_...` or `service_role`) from Supabase → Project Settings → API Keys into `backend/.env`.

## Email Delivery Issues
- Emails show `skipped`: No SMTP or Resend credentials are configured in `backend/.env`. In-app notifications continue working.
- Emails show `failed`: Check the delivery error message under **Alerts & Updates → Delivery Tracking & Retries**. Common causes: invalid Gmail App Password (must use App Password, not account password) or unverified Resend domain.
- Emails show `accepted_by_provider`: The provider accepted the send request; independent inbox delivery confirmation requires provider webhooks.
- Use **Retry Failed Emails** (admin/coordinator) after fixing credentials.

## Emergency Location Sharing
- Browser geolocation requires `https://` (or `http://localhost` / `http://127.0.0.1`). If permission is denied, users can still submit SOS alerts without GPS coordinates and optionally type a room/landmark note.

## Cookies / Login Issues Behind Reverse Proxy
- Ensure `TRUST_PROXY=1`, `COOKIE_SECURE=true`, and your proxy forwards `X-Forwarded-Proto https`.
- If testing locally over plain HTTP, leave `COOKIE_SECURE` unset or `false`.

## Report Exports
- Coordinators receive `403` on `type=users` exports by design (admin-only PII protection).
- CSV/Excel cells beginning with `=`, `+`, `-`, or `@` are prefixed with `'` to prevent spreadsheet formula injection.
