# Production Deployment Guide

## 1. Pre-Deployment Checklist
- [ ] Supabase project created and `database/supabase-schema.sql` executed.
- [ ] Migrations `001` through `006` reviewed and approved before running against live Supabase.
- [ ] `npm run test:supabase` passes (verifying RLS blocks public keys on every table).
- [ ] Strong random `JWT_SECRET` (≥ 32 chars) generated and stored in secure environment config.
- [ ] `AUTH_MODE=supabase` configured with `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, `SEED_DEMO_DATA=false`.
- [ ] SMTP or Resend credentials configured for transactional emails (verify sender domain if using Resend).
- [ ] Valid TLS certificate prepared for HTTPS termination.

## 2. Docker Deployment (Single Container)
```bash
docker compose up -d --build
```
Check health:
```bash
curl http://127.0.0.1:4000/api/health/ready
```

## 3. Docker Deployment with Nginx HTTPS Reverse Proxy
1. Update `server_name` in `deploy/nginx.conf` to your domain.
2. Place TLS certificates in `deploy/certs/fullchain.pem` and `deploy/certs/privkey.pem` (never commit certificates or private keys).
3. Start both containers:
   ```bash
   docker compose --profile proxy up -d --build
   ```

## 4. Container Hardening Included
- Multi-stage build (frontend compiled cleanly, dev dependencies omitted from runtime image).
- Non-root `node` user.
- `read_only: true` root filesystem with tmpfs `/tmp`.
- `no-new-privileges:true` and `cap_drop: [ALL]`.
- Healthchecks using `/api/health/ready`.
- Automatic `restart: unless-stopped`.
- Graceful `SIGTERM` / `SIGINT` shutdown.

## 5. Multi-Instance Note
Rate limiters are currently in-memory per process. If scaling beyond one API replica, replace the limiter store with Redis or enforce shared rate limiting at the ingress/API gateway.
