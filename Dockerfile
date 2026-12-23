# Smart Elderly Assistance & Care Management System — Multi-stage Production Dockerfile
# Builds React/Tailwind frontend and runs hardened Express backend as non-root user.

# ---- Stage 1: Build Frontend ----
FROM node:22-alpine AS frontend-builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY frontend/package.json ./frontend/package.json
COPY backend/package.json ./backend/package.json

RUN npm ci --workspace=frontend --include-workspace-root=false

COPY frontend ./frontend
RUN npm run build -w frontend

# ---- Stage 2: Production Backend + Static Frontend ----
FROM node:22-alpine AS production
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000
ENV HOST=0.0.0.0
ENV SERVE_FRONTEND=true

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json

RUN npm ci --workspace=backend --omit=dev --include-workspace-root=false && npm cache clean --force

COPY --chown=node:node backend/src ./backend/src
COPY --chown=node:node backend/scripts ./backend/scripts
COPY --chown=node:node --from=frontend-builder /app/frontend/dist ./frontend/dist

# Ensure non-root writable data directory only if explicitly needed
RUN mkdir -p /app/backend/data && chown -R node:node /app/backend/data

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/src/server.js"]
