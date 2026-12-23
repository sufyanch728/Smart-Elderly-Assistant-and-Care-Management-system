# API Reference

Base path: `/api`. All authenticated routes require the `se_session` HttpOnly cookie. All state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) require header `X-Requested-With: CareConnect`.

## Health
- `GET /api/health` — Database connectivity, mode, email config boolean, uptime.
- `GET /api/health/ready` — Readiness probe (`200` when DB responds, `503` otherwise).

## Authentication & Users
- `GET /api/auth/setup-status`
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`
- `POST /api/auth/verify-email`, `POST /api/auth/resend-verification` *(supabase/local modes)*
- `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`
- `GET /api/auth/me`, `PUT /api/auth/me`
- `GET /api/auth/users`, `GET /api/auth/users/:id` *(coordinator/admin)*
- `POST /api/auth/users`, `PATCH /api/auth/users/:id` *(admin)*
- `POST /api/auth/users/:id/reset-code` *(admin, legacy mode)*, `POST /api/auth/users/:id/send-reset-email` *(admin, supabase/local modes)*

## Core Care Modules
- **Profiles & Contacts:** `GET|POST /api/profiles`, `GET|PUT /api/profiles/:id`, `GET|POST /api/contacts`, `PUT|DELETE /api/contacts/:id`, `GET /api/caregivers`, `PATCH /api/caregivers/me/availability`, `PATCH /api/caregivers/:id`
- **Requests & Categories:** `GET|POST /api/requests`, `GET /api/requests/:id`, `PATCH /api/requests/:id/status`, `POST /api/requests/:id/assign`, `GET|POST /api/categories`, `PATCH /api/categories/:id`
- **Tasks:** `GET /api/tasks`, `GET /api/tasks/:id`, `PATCH /api/tasks/:id/status`
- **Medications:** `GET|POST /api/medications`, `PUT|DELETE /api/medications/:id`, `POST /api/medications/:id/record`, `GET /api/medication-records`
- **Appointments:** `GET|POST /api/appointments`, `PUT|DELETE /api/appointments/:id`, `PATCH /api/appointments/:id/status`
- **Transport:** `GET|POST /api/transport`, `PATCH /api/transport/:id`
- **Feedback:** `GET|POST /api/feedback`

## Complaints (Stage E)
- `GET /api/complaint-categories`, `POST /api/complaint-categories` *(admin)*, `PATCH /api/complaint-categories/:id` *(admin)*
- `GET /api/complaints/staff`, `GET /api/complaints/analytics` *(coordinator/admin)*
- `GET|POST /api/complaints`, `GET /api/complaints/:id`, `PATCH /api/complaints/:id` *(coordinator/admin)*
- `POST /api/complaints/:id/activities` *(coordinator/admin; internal notes stripped for non-staff)*

## Emergency Response (Stage F)
- `GET /api/emergency` — Role-scoped list with filters (`status`, `category`, `priority`, `q`, `date_from`, `date_to`).
- `GET /api/emergency/:id` — Detailed alert with timeline `events`, `assignments`, `escalations`, and contact `deliveries`.
- `POST /api/emergency` — Create SOS alert (reference code, category, priority, optional location sharing, honest `delivery_summary`).
- `PATCH /api/emergency/:id/acknowledge` *(coordinator/admin)*
- `POST /api/emergency/:id/assign` *(coordinator/admin)* — Assign or reassign approved active caregiver.
- `PATCH /api/emergency/:id/assignment-response` *(assigned caregiver)* — `accept` or `decline` (reason required).
- `PATCH /api/emergency/:id/status` *(coordinator/admin or assigned caregiver)* — Validated transitions + optional `arrived: true`.
- `POST /api/emergency/:id/notes` *(coordinator/admin or assigned caregiver)*
- `PATCH /api/emergency/:id/escalate` *(coordinator/admin)* — Manual escalation.
- `PATCH /api/emergency/:id/resolve` *(coordinator/admin/family/assigned caregiver)*
- `PATCH /api/emergency/:id/close` *(coordinator/admin)*
- `GET /api/emergency/analytics` *(coordinator/admin)*
- `GET /api/emergency/escalation-rules` *(coordinator/admin)*, `POST|PATCH /api/emergency/escalation-rules` *(admin)*
- `POST /api/emergency/escalations/run` *(coordinator/admin)*

## Advanced Notifications (Stage F)
- `GET /api/notifications`, `GET /api/notifications/history`
- `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/:id/unread`, `POST /api/notifications/read-all`
- `GET|PUT /api/notification-preferences` (in-app categories + email preferences)
- `GET /api/notifications/deliveries` (own rows for non-staff; all rows for staff)
- `GET /api/notifications/status` *(coordinator/admin)*
- `POST /api/notifications/retry-failed` *(coordinator/admin)*
- `GET /api/reminders`, `POST /api/scheduler/run` *(coordinator/admin)*

## Analytics, Reporting & Exports (Stage G)
- `GET /api/reports/summary` *(role-scoped)*
- `GET /api/reports/admin-dashboard` *(coordinator/admin)*
- `GET /api/reports/analytics?range=today|7d|30d|90d|custom&date_from=&date_to=&role=&category=&status=` *(coordinator/admin)*
- `GET /api/reports/exports/:format?type=...` *(formats: `csv`, `pdf`, `xlsx`; types: `users` [admin-only], `care_operations`, `emergencies`, `complaints`, `caregiver_performance`, `monthly_summary`)*
- `GET /api/reports/export.csv` *(legacy compatibility CSV)*
- `GET /api/reports/history` *(coordinator/admin; `admin_only` exports hidden from coordinators)*
- `GET /api/audit-logs` *(coordinator/admin)*
- `GET /api/settings`, `PUT /api/settings` *(admin)*
