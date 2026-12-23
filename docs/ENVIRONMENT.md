# Environment Configuration Guide

Copy `backend/.env.example` to `backend/.env` and configure variables securely. **Never commit `.env` files or expose secret keys to the frontend.**

## Core Server Settings
| Variable | Required (Prod) | Description |
|---|---|---|
| `NODE_ENV` | Yes (`production`) | Enables strict production config validation, JSON structured logging, and secure defaults. |
| `PORT` | No (`4000`) | HTTP listen port for Express. |
| `HOST` | No (`127.0.0.1`) | Bind host (`0.0.0.0` inside Docker). |
| `SERVE_FRONTEND` | Docker (`true`) | Serves `frontend/dist` with SPA fallback from Express. |
| `TRUST_PROXY` | Behind proxy (`1`) | Enables accurate client IP extraction for rate limits. |
| `CORS_ORIGIN` | Optional | Comma-separated allowed origins when frontend is hosted on another origin. |

## Security & Session Settings
| Variable | Required (Prod) | Description |
|---|---|---|
| `JWT_SECRET` | **Yes** | Strong random string (≥ 32 characters). Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. |
| `SESSION_HOURS` | No (`12`) | Session lifetime in hours (`1–168`). |
| `COOKIE_SECURE` | Auto (`true` in prod) | Enforces `Secure` flag on `se_session` HttpOnly cookie (requires HTTPS). |
| `AUTH_MODE` | **Yes** | `supabase` (recommended for prod), `legacy` (temporary rollback), or `local` (tests/dev only — forbidden in prod). |

## Supabase Settings
| Variable | Required (Prod) | Description |
|---|---|---|
| `SUPABASE_URL` | **Yes** | Project URL from Supabase Dashboard → Project Settings → API. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** | Server-side secret key (`sb_secret_...` or legacy `service_role`). Bypasses RLS — Express enforces RBAC/ownership. |
| `SUPABASE_PUBLISHABLE_KEY` | Yes when `AUTH_MODE=supabase` | Public/publishable key used server-side for isolated request-scoped auth calls. |
| `SEED_DEMO_DATA` | No (`false`) | Keep `false` in production. |

## Email Delivery (SMTP or Resend)
Choose **one** provider for notification emails and legacy password resets:
- **SMTP** (`SMTP_HOST` takes priority): `SMTP_HOST`, `SMTP_PORT` (`465` SSL / `587` STARTTLS), `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, optional `EMAIL_REPLY_TO`.
- **Resend**: `RESEND_API_KEY`, `EMAIL_FROM` (verified domain required for arbitrary recipients), optional `EMAIL_REPLY_TO`.

> Provider acceptance is recorded as `accepted_by_provider`, never claimed as verified inbox delivery.
