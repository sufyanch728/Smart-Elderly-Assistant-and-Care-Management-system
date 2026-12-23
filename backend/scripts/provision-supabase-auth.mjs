// Idempotent provisioning script to link existing public.users rows to Supabase Auth (auth.users).
//
// Usage:
//   Dry-run (default, ZERO writes): node --env-file=backend/.env backend/scripts/provision-supabase-auth.mjs
//   Apply changes:                  node --env-file=backend/.env backend/scripts/provision-supabase-auth.mjs --apply
//
// Safety guarantees:
//   - Dry-run by default; requires explicit --apply flag to mutate anything.
//   - NEVER marks existing user emails as verified (email_confirm: false).
//     Users establish inbox ownership and set their new password via 6-digit email OTP.
//   - NEVER logs email addresses, names, passwords, OTPs, tokens, or secret keys.
//   - NEVER overwrites public.users.id, role, status, token_version, or existing foreign keys.
//   - Fully idempotent: skips already-linked rows and reuses matching unlinked auth.users rows
//     instead of creating duplicates. Detects conflicting auth_user_id links and aborts that row.
//   - Per-user error isolation: partial failures are counted cleanly and safe to re-run.
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const apply = process.argv.includes('--apply');
const url = process.env.SUPABASE_URL ? String(process.env.SUPABASE_URL).trim() : '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ? String(process.env.SUPABASE_SERVICE_ROLE_KEY).trim() : '';

if (!url || !serviceKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (e.g. via --env-file=backend/.env).');
  process.exit(1);
}
if (serviceKey.startsWith('sb_publishable_')) {
  console.error('Error: SUPABASE_SERVICE_ROLE_KEY must be the secret/service-role key, not a publishable key.');
  process.exit(1);
}

const sb = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const norm = e => String(e || '').trim().toLowerCase();

async function loadAllAuthUsers() {
  const byEmail = new Map();
  let page = 1;
  const perPage = 200;
  while (page <= 100) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`Failed to list auth.users (page ${page}): ${error.message}`);
    const list = data?.users || [];
    for (const u of list) {
      if (u.email) byEmail.set(norm(u.email), u);
    }
    if (list.length < perPage) break;
    page++;
  }
  return byEmail;
}

const { data: users, error: usersErr } = await sb
  .from('users')
  .select('id,email,role,status,auth_user_id,auth_provider,email_verified_at');

if (usersErr) {
  if (usersErr.code === '42703') {
    console.error('Error: Migration 003 columns missing on public.users. Review and run database/migrations/003_supabase_auth_link.sql first.');
  } else {
    console.error(`Error reading public.users: ${usersErr.code || 'unknown'}`);
  }
  process.exit(1);
}

const authUsersByEmail = await loadAllAuthUsers();
const linkedAuthIds = new Set((users || []).map(u => u.auth_user_id).filter(Boolean));

const summary = {
  mode: apply ? 'apply' : 'dry-run',
  public_users_total: (users || []).length,
  auth_users_existing_total: authUsersByEmail.size,
  skipped_already_linked: 0,
  linked_existing_auth_user: 0,
  created_and_linked: 0,
  would_link_existing: 0,
  would_create_and_link: 0,
  conflicts: 0,
  errors: 0,
};

for (const u of users || []) {
  try {
    if (u.auth_user_id) {
      summary.skipped_already_linked++;
      continue;
    }
    const email = norm(u.email);
    if (!email) {
      summary.conflicts++;
      continue;
    }

    const existingAuth = authUsersByEmail.get(email);
    if (existingAuth) {
      if (linkedAuthIds.has(existingAuth.id)) {
        // Another public.users row already claims this auth.users UUID — refuse to duplicate link.
        summary.conflicts++;
        continue;
      }
      if (!apply) {
        summary.would_link_existing++;
        continue;
      }
      const { error: updErr } = await sb
        .from('users')
        .update({
          auth_user_id: existingAuth.id,
          auth_provider: 'supabase',
          // Mirror verification only if Supabase Auth already confirmed inbox ownership.
          email_verified_at: existingAuth.email_confirmed_at || u.email_verified_at || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', u.id)
        .is('auth_user_id', null);
      if (updErr) { summary.errors++; continue; }
      linkedAuthIds.add(existingAuth.id);
      summary.linked_existing_auth_user++;
      continue;
    }

    if (!apply) {
      summary.would_create_and_link++;
      continue;
    }

    // Create unverified (email_confirm: false) with a random unusable password.
    // Users prove inbox ownership and choose their password via 6-digit email OTP.
    const { data: created, error: createErr } = await sb.auth.admin.createUser({
      email,
      password: crypto.randomBytes(32).toString('base64url'),
      email_confirm: false,
      ban_duration: u.status === 'inactive' ? '876000h' : 'none',
    });
    if (createErr || !created?.user) {
      summary.errors++;
      continue;
    }
    const newAuthId = created.user.id;
    const { error: updErr } = await sb
      .from('users')
      .update({
        auth_user_id: newAuthId,
        auth_provider: 'supabase',
        email_verified_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', u.id)
      .is('auth_user_id', null);
    if (updErr) {
      // Compensation: remove the orphan auth.users account if linking failed.
      try { await sb.auth.admin.deleteUser(newAuthId); } catch { }
      summary.errors++;
      continue;
    }
    authUsersByEmail.set(email, created.user);
    linkedAuthIds.add(newAuthId);
    summary.created_and_linked++;
  } catch {
    summary.errors++;
  }
}

console.log(JSON.stringify(summary, null, 2));
if (summary.errors > 0 || summary.conflicts > 0) process.exit(1);
