# Final System Architecture Documentation

## Pattern: 3-Tier Modular Monolith
1. **Presentation Tier (React 19 + Tailwind CSS + Vite):**
   - Responsive single codebase for mobile, tablet, and desktop.
   - Accessible elderly-first UI (large targets, high contrast, clear labels, confirmation dialogs).
   - Zero database or Supabase credentials in the browser bundle.
2. **Application Tier (Node.js 22 + Express 4):**
   - Modular routers under `backend/src/modules/`: `auth`, `profiles`, `requests`, `tasks`, `medications`, `appointments`, `emergency`, `transport`, `notifications`, `reports`, `complaints`.
   - Shared services: `authProvider.js`, `notificationService.js`, `email.js`, `exportUtils.js`, `logger.js`, `shared.js`, `config.js`.
   - Security middleware: HttpOnly Strict JWT cookie sessions (re-validated against DB on every request), CSRF header guard, RBAC + ownership authorization, rate limiting, security headers (HSTS, nosniff, DENY, no-referrer, Permissions-Policy).
3. **Data Tier (Supabase PostgreSQL / Local SQLite):**
   - PostgreSQL with Row Level Security enabled on every table and zero public policies.
   - Backend uses `service_role` server-side only.
   - Append-only `audit_logs` protected by PostgreSQL triggers (and equivalent SQLite triggers).

## Stage Delivery Summary
- **Stage A–D:** Infrastructure, Supabase integration, Auth/RBAC, core care modules, role-specific dashboards.
- **Stage E:** Complaint Management System (Migration `004`).
- **Stage F:** Emergency Response Command Center, caregiver accept/decline, escalation rules & logs, advanced notification dispatcher with deduplication, retry handling, email preference controls, and honest delivery tracking (Migration `005`).
- **Stage G:** Analytics dashboard, date/category/role/status filters, accessible charts (bar, column, donut, line trend + table toggles), care quality operational metrics, CSV/PDF/XLSX exports with formula-injection protection, reporting history (Migration `006`).
- **Stage H:** Structured secret-scrubbing logger, request IDs, hardened headers, graceful shutdown, readiness probe, Docker + Nginx HTTPS configs, Vite bundle splitting, security audit, and full documentation suite.
