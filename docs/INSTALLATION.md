# Installation & Local Development Guide

## Prerequisites
- **Node.js 22 or newer** (`node --version`)
- **npm** (bundled with Node.js)
- Optional: **Docker Desktop** (for containerized deployment testing)
- Optional: **Supabase project** (for PostgreSQL + Supabase Auth production mode)

## Quick Start (Local SQLite Demo Mode)
1. Clone or extract the repository and open a terminal in the project root:
   ```bash
   cd smart-elderly-react-supabase
   ```
2. Install dependencies for both workspaces (`frontend` and `backend`):
   ```bash
   npm install
   ```
3. Start both the Express API (`:4000`) and Vite React frontend (`:5173`):
   ```bash
   npm run dev
   ```
4. Open `http://127.0.0.1:5173` in your browser.
   API health endpoint: `http://127.0.0.1:4000/api/health`.

Local SQLite automatically creates `backend/data/smart-elderly.db`, applies all tables and indexes (including Migrations 001–006 equivalents), and seeds demo users when empty.

## Demo Accounts (Local Mode Only)
| Role | Email | Password |
|---|---|---|
| Elderly | `elderly@demo.local` | `elderly123` |
| Family | `family@demo.local` | `family123` |
| Caregiver | `caregiver@demo.local` | `caregiver123` |
| Coordinator | `coordinator@demo.local` | `coordinator123` |
| Admin | `admin@demo.local` | `admin123` |

> Never use demo passwords in production.

## Useful Scripts
- `npm test` — Runs full automated API, security, admin, complaints, emergency, notifications, analytics, exports, password-reset, and auth migration suites on throwaway SQLite databases.
- `npm run build` — Builds the React frontend into `frontend/dist`.
- `npm run test:supabase` — Read-only verification against a configured Supabase project (`backend/.env`).
- `npm start` — Starts the Express backend directly.
