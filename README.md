# CareConnect — Smart Elderly Assistance & Care Management System

Full project: one responsive React.js + Tailwind CSS frontend (mobile-style + desktop layouts),
one Node.js + Express REST API backend (3-tier modular monolith), and Supabase (PostgreSQL)
database design with a local demo mode so it runs immediately without a Supabase account.

> Source note: this was built to the Software Architecture Document (v2 React/Tailwind/Supabase)
> and the mobile (25 screens) + desktop (14 screens) UI/UX design documents provided for this
> project. The SRS/SDD files themselves were not in the workspace when this code was built.

## Stack

| Layer | Technology |
|---|---|
| Frontend | React.js + Tailwind CSS (Vite), one responsive codebase |
| Backend | Node.js + Express REST API, one application, 10 modules |
| Auth | JWT + bcrypt password hashing, role-based middleware |
| Database (designed) | Supabase (PostgreSQL) — see `database/supabase-schema.sql` |
| Database (local demo) | SQLite file via Node built-in `node:sqlite`, auto-created + seeded |

Roles: **elderly, family, caregiver, coordinator, admin**. Caregiver registration needs admin approval.

## Run on Windows (one command at a time)

You need **Node.js 22 or newer**. Extract the zip first, then open PowerShell:

```
node --version
```
```
cd D:\smart-elderly-react-supabase
```
(Use your real extracted folder path.)
```
npm install
```
```
npm run dev
```

Then open **http://127.0.0.1:5173** in your browser.
API: **http://127.0.0.1:4000** · Health: **http://127.0.0.1:4000/api/health**

Keep the PowerShell window open while using the app. Press `Ctrl+C` to stop.

Build check: `npm run build`

Tests:
- `npm test` — starts a throwaway backend (local SQLite, temporary database, demo seed), runs the
  API tests, the security tests (authentication, sessions, CSRF, role + ownership
  authorization) and the admin tests (dashboard accuracy, user management, role changes,
  bootstrap closure, audit logging — all five roles), then cleans up. Does not touch your real local or Supabase data.
- `npm run test:supabase` — checks the Supabase project: the secret key connects and the schema
  is current; the public key is refused for read/insert/update/delete on every table; no secret
  key appears in the frontend source/build. Read-only; loads `backend/.env`.
- `npm run test:api` — the API tests only, against an already running server (`API_BASE`).

## Demo logins (local demo mode, or Supabase mode with `SEED_DEMO_DATA=true`)

| Role | Email | Password |
|---|---|---|
| Elderly | elderly@demo.local | elderly123 |
| Family | family@demo.local | family123 |
| Caregiver | caregiver@demo.local | caregiver123 |
| Coordinator | coordinator@demo.local | coordinator123 |
| Admin | admin@demo.local | admin123 |

Seed data includes an elderly profile, family/emergency contacts, caregivers, service categories,
requests + a care task, medications, an appointment, a transport request and notifications.
To reset demo data in local mode, stop the server and delete `backend/data/smart-elderly.db`,
then run `npm run dev` again.

## Local demo mode vs Supabase mode

- **Local demo mode (default):** no `.env` needed. The backend creates
  `backend/data/smart-elderly.db` (SQLite) with the same tables and seed data.
  This is **not** Supabase — it exists so the project runs immediately for demo/viva.
- **Supabase mode:** the backend uses Supabase PostgreSQL. The frontend never holds
  database credentials; only the Express backend connects, server-side.

### Supabase setup

1. Create a free project at supabase.com.
2. Open **SQL Editor**, paste all of `database/supabase-schema.sql`, and run it.
   It creates all tables, indexes, enables Row Level Security with no public policies
   (browser clients cannot access tables directly), grants the backend role access, and
   adds service categories.
   **Existing projects:** also run every file in `database/migrations/` in order
   (`001_add_token_version.sql`, `002_admin_foundation.sql`). The backend refuses to start and names the
   missing migration if the schema is out of date.
3. In Supabase, copy **Project URL** and the **secret key** (`sb_secret_…`, or the legacy
   `service_role` key) from Project Settings → API Keys. Never put it in the frontend or share it.
4. Copy `backend/.env.example` to `backend/.env` and fill in
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and a random `JWT_SECRET` of at least 32
   characters (the backend refuses to start in Supabase mode without one).
5. Run `npm run dev` again. Supabase starts with no users: open the app and register
   the first account as **admin** (offered only while no admin exists). Admins then
   assign coordinator/admin roles from User management; the public sign-up form only
   offers elderly, family and caregiver. To load the demo accounts/data instead, add
   `SEED_DEMO_DATA=true` to `backend/.env` before the first start (empty `users` table).
6. Check http://127.0.0.1:4000/api/health — `database_mode` should say `supabase` and
   `database_connected` should be `true` (the health check queries the database).

## Architecture

3-tier modular monolith: presentation tier (React + Tailwind) → application tier
(one Express API, 10 modules) → data tier (Supabase PostgreSQL / local SQLite demo).
Modules: Auth & Users, Profiles & Contacts, Requests, Tasks, Medications, Appointments,
Emergency, Transport, Notifications (+ reminder scheduler), Reports & Feedback.
Each module owns its tables; status changes create in-app notifications; important
actions are written to the audit log. Illegal status moves are rejected by the API
(request: Submitted → Assigned → In Progress → Completed/Cancelled).

Responsive design: small screens show the mobile layout (bottom tabs
Home/Requests/Meds/Alerts/More, text ≥16px, buttons ≥56px, large red SOS);
large screens show the desktop layout (dark-teal sidebar, top bar, stat cards, tables).
Colours: teal `#0E7C6B`, dark `#0A5C50`, light `#E2F2ED`, amber `#F59E0B`, red `#D64545`.
Status colours: Submitted blue, Assigned purple, In Progress amber, Completed green, Cancelled grey.

## Folder structure

```
smart-elderly-react-supabase/
  frontend/            React.js + Tailwind CSS
    src/App.jsx        app shell, navigation, role-aware routing, feature pages
    src/admin.jsx      admin dashboard, user management, audit log
    src/ui.jsx         shared UI: fields, badges, data hook, dialogs, toasts, skeletons, pagination
    src/api.js         API client (cookie session + CSRF header)
  backend/             Node.js + Express
    src/server.js      API entry point (startup checks, security headers, CSRF guard)
    src/config.js      environment configuration (JWT secret, cookie, CORS)
    src/db.js          Supabase / local SQLite data layer, connection check, seed
    src/shared.js      sessions, roles, ownership rules, rate limits, notifications, audit
    .env.example       all environment variables, documented
    src/modules/       auth, profiles, requests, tasks, medications,
                       appointments, emergency, transport, notifications, reports
  database/supabase-schema.sql
  database/migrations/ incremental schema changes for existing Supabase projects
  tests/run-tests.mjs  npm test: throwaway server + API and security suites
  tests/api-test.mjs, tests/security-test.mjs, tests/admin-test.mjs, tests/supabase-security-test.mjs
  README.md
```

## Feature → module → screen mapping

| Feature (architecture doc) | Backend module | Screens (mobile MOB / desktop WEB) |
|---|---|---|
| Registration, login, roles, caregiver approval | Auth & Users | MOB-001…005 Splash/Welcome/Login/Register/Forgot · WEB-001 Login |
| Elderly profiles, family/emergency contacts | Profiles & Contacts | MOB-022/023 Family home, Profile · WEB-007 Elderly Profiles |
| Assistance request submit/track | Requests | MOB-006…009 Dashboard/New/My Requests/Detail · WEB-005 Requests |
| Coordinator triage + assignment | Requests + Tasks | WEB-003 Triage Queue · WEB-004 Assignment Console |
| Caregiver tasks + availability | Tasks | MOB-019…021 My Tasks/Detail/Availability |
| Medication schedules, taken/skipped, reminders | Medications | MOB-010/011 Medications/Add · WEB-009 Medication Overview |
| Appointments book/reschedule/cancel | Appointments | MOB-012/013 Appointments/Add · WEB-008 Appointments |
| Emergency SOS, priority contact notification, resolve | Emergency | MOB-014 Emergency · WEB-010 Emergency Console |
| Transport request/assign/trips | Transport | MOB-015/016 Transport/My Trips |
| Notifications, preferences, reminder scheduler | Notifications | MOB-017/018 Notifications/Preferences |
| Feedback/rating | Reports & Feedback | MOB-024 Feedback |
| Dashboard, reports, CSV export | Reports & Feedback | WEB-002 Admin Dashboard · WEB-011 Reports |
| Caregiver roster | Profiles & Contacts | WEB-006 Caregiver Roster |
| Audit log | Shared audit helper | WEB-012 Audit Log |
| User management, settings, categories | Auth & Users / Reports | WEB-013 User Management · WEB-014 Settings |
| UI states showcase | Frontend | MOB-025 UI States |

## Administration (admin; coordinators read-only)

- **Admin dashboard** (home page for admins/coordinators): registered users, elderly profiles,
  caregivers, family members, coordinators, pending and active requests, active emergencies,
  users-by-role and requests-by-status charts, 14-day registrations chart, recent registrations,
  recent activity and an emergency overview — all computed live from the database.
- **Users**: search by name/email, filter by role and status, pagination, registration date and
  last activity, details (linked elderly profiles, caregiver/elderly profile, recent activity),
  edit name/email/phone, change role, suspend/reactivate/approve, issue reset codes, and
  **Add user** for any role (the new user gets a one-time setup code and chooses their own
  password via "Forgot password"; admins never set passwords). Sensitive actions ask for
  confirmation.
- **Audit log**: append-only, filter by action, search, pagination.
- Rules: only admins change accounts; nobody changes their own role or suspends themselves;
  the last active admin can never be removed; first-admin self-registration closes permanently
  once an admin exists (stored as the reserved, API-protected setting `admin_bootstrap_closed`).

## Security model

**Authentication (custom JWT + bcrypt, one system).** Passwords are bcrypt-hashed. Login sets
an `HttpOnly; SameSite=Strict; Path=/api` session cookie (plus `Secure` in production) holding a
JWT (HS256, 12 h by default) that contains only the user id and `token_version`. JavaScript
never sees the token. On **every** request the backend verifies the JWT, loads the user from the
database, and checks the account is `active` and `token_version` matches — so the role and
status always come from the database, never from the token or the frontend.

**Audit log.** Logins, registrations, user creation and edits (field names only), role changes,
activation/suspension, reset-code issue, settings changes and every refused staff/admin-only
request are recorded with actor, action, affected record, time and non-sensitive JSON details
(fields whose names look like passwords, tokens, codes or keys are dropped). Migration 002
makes `audit_logs` append-only in Supabase (UPDATE/DELETE/TRUNCATE revoked plus a blocking
trigger); local SQLite mode installs equivalent triggers.

**Session revocation.** `users.token_version` is incremented on logout, password reset, role
change and deactivation, which immediately invalidates every session of that user (logout signs
the user out on all devices).

**Other protections.** CSRF: state-changing requests must send `X-Requested-With: CareConnect`
(plus SameSite=Strict). Login is throttled (10 failures per email+IP, 50 per IP, per 15 min);
register/forgot/reset are rate-limited. Passwords ≥ 8 characters. Errors never return database
internals. Security headers (nosniff, frame DENY, no-referrer, no-store). CORS is off unless
`CORS_ORIGIN` is set. The server refuses to start with a weak `JWT_SECRET` (Supabase/production)
or an unreachable/out-of-date database.

**Authorization (enforced in Express, `backend/src/shared.js`).** `auth` → `roles(...)` →
ownership checks (`elderlyContext`, `canAccessElderly` read/manage, `canManageElderly`), and
update routes only accept whitelisted fields (`pick`) so owner/foreign-key columns cannot be
changed.

| Role | Can see | Can change |
|---|---|---|
| Elderly | own profile and its records | own profile, contacts (incl. linking a family account), requests (create/cancel), meds, appointments, transport, SOS, feedback |
| Family | only profiles they are explicitly linked to (`family_members.user_id`) | same as elderly for linked profiles, but cannot link other accounts |
| Caregiver | assigned tasks/requests/trips, and read-only records of the elderly they are assigned to | own task progress, status/notes of own trips, record medication taken, resolve alerts for assigned elderly, own availability |
| Coordinator | everything operational, users list, audit log | assign caregivers, manage requests/trips/records, run scheduler |
| Admin | everything | plus users, roles, approvals, reset codes, settings, categories |

Users cannot change their own role; admins cannot remove their own admin access. Public sign-up
offers elderly/family/caregiver only (admin only while no admin exists).

**Database (Supabase) model.** Only the Express backend talks to Supabase, using the secret
(service_role) key, which **bypasses Row Level Security** — so the backend checks above run
before every privileged query. RLS is enabled on every table with **no policies**, and the
`anon`/`authenticated` roles have no table grants, so the public (publishable) key cannot read
or write anything (`npm run test:supabase` proves this for all 18 tables). The secret key lives
only in `backend/.env`; the frontend has no Supabase client or keys.

## API endpoints (base `/api`; session cookie + `X-Requested-With` header, except health and login/register)

- `GET /health`
- Auth: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET|PUT /auth/me`,
  `POST /auth/forgot-password`, `POST /auth/reset-password`,
  `GET /auth/setup-status`, `GET /auth/users?q=&role=&status=&page=&page_size=` (admin/coordinator),
  `GET /auth/users/:id` (admin/coordinator), `POST /auth/users` (admin: create any role),
  `PATCH /auth/users/:id` (admin: name/email/phone/role/status), `POST /auth/users/:id/reset-code` (admin)
- Profiles: `GET|POST /profiles`, `GET|PUT /profiles/:id`, `GET|POST /contacts`,
  `PUT|DELETE /contacts/:id`, `GET /caregivers`, `PATCH /caregivers/me/availability`,
  `PATCH /caregivers/:id`
- Requests: `GET|POST /requests`, `GET /requests/:id`, `PATCH /requests/:id/status`,
  `POST /requests/:id/assign` (coordinator/admin), `GET|POST /categories`, `PATCH /categories/:id`
- Tasks: `GET /tasks`, `GET /tasks/:id`, `PATCH /tasks/:id/status` (accept/start/complete)
- Medications: `GET|POST /medications`, `PUT|DELETE /medications/:id`,
  `POST /medications/:id/record` (taken/skipped), `GET /medication-records`
- Appointments: `GET|POST /appointments`, `PUT|DELETE /appointments/:id`,
  `PATCH /appointments/:id/status` (reschedule/cancel/complete)
- Emergency: `GET|POST /emergency` (SOS: record first, notify contacts in priority order),
  `PATCH /emergency/:id/resolve`
- Transport: `GET|POST /transport`, `PATCH /transport/:id` (assign provider/status)
- Notifications: `GET /notifications`, `PATCH /notifications/:id/read`,
  `POST /notifications/read-all`, `GET|PUT /notification-preferences`,
  `GET /reminders`, `POST /scheduler/run`
- Reports: `POST|GET /feedback`, `GET /reports/summary`, `GET /reports/export.csv`,
  `GET /reports/admin-dashboard` (admin/coordinator), `GET /audit-logs?action=&q=&page=` (admin/coordinator),
  `GET|PUT /settings` (PUT admin; reserved keys refused)

## Honest limits

- No native mobile app — one responsive website for phone and desktop browsers.
- In-app notifications only; no phone push notifications, SMS, or email provider.
  Forgot-password is therefore admin-assisted: the request notifies admins in-app, and an
  admin issues a one-time code (hashed, expires in 1 hour, 5 attempts) from User management.
- Rate limits are in-memory per server process; use a shared store (e.g. Redis) if the API
  is ever run as several instances. Logout ends all of a user's sessions, not just one device.
- Local demo mode is SQLite, not Supabase; use the Supabase setup above for the
  designed database. Supabase mode needs your own Supabase project and keys.
- The system coordinates care and notifies people; it does not diagnose, prescribe,
  or replace professional emergency services.
- Demo passwords and the default JWT secret are for local demo only — change them
  before any real deployment.

## Stages F, G & H Additions

- **Stage F (Emergency Response & Advanced Notifications):** Emergency Command Center, validated status workflow (`New`, `Acknowledged`, `Assigned`, `Responding`, `Resolved`, `Closed`, `Cancelled`), caregiver accept/decline with required reason, configurable escalation rules & logs, notification deduplication, email preference controls, honest delivery tracking (`accepted_by_provider` vs `delivered`), and retry handling (`database/migrations/005_emergency_and_notifications.sql`).
- **Stage G (Analytics & Advanced Reporting):** Live analytics API with date/category/role/status filters, accessible charts (bar, column, donut, line trend + table toggles), care quality operational indicators, PDF/Excel (`.xlsx`)/CSV exports with formula-injection protection and role-scoped access, and export history (`database/migrations/006_reports_history.sql`).
- **Stage H (Production Readiness):** Structured secret-scrubbing logger, request IDs, hardened security headers, graceful shutdown, `/api/health/ready`, Vite bundle chunking, Docker multi-stage Dockerfile, `docker-compose.yml`, and Nginx HTTPS template (`deploy/nginx.conf`).

## Documentation Suite

- [Installation Guide](docs/INSTALLATION.md)
- [Environment Configuration](docs/ENVIRONMENT.md)
- [Database Migrations](docs/DATABASE_MIGRATIONS.md)
- [Backup & Restoration](docs/BACKUP_AND_RESTORATION.md)
- [API Reference](docs/API_REFERENCE.md)
- [Roles & Permissions](docs/ROLES_AND_PERMISSIONS.md)
- [Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md)
