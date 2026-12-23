// Test-only preload hook loaded by tests/run-tests.mjs on the throwaway password-reset
// test server. Intercepts outbound HTTPS calls to Resend's /emails endpoint so tests exercise
// the real official Resend SDK without making real network calls or adding test backdoors
// to production code.
import fs from 'node:fs';

const logFile = process.env.TEST_EMAIL_LOG;
const realFetch = globalThis.fetch;

if (logFile) {
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    if (url.startsWith('https://api.resend.com/emails')) {
      const rawBody = init?.body ? String(init.body) : '{}';
      let payload = {};
      try { payload = JSON.parse(rawBody); } catch {}
      const recipients = Array.isArray(payload.to) ? payload.to : [payload.to].filter(Boolean);
      const shouldFail = recipients.some(r => String(r).includes('fail-delivery@'));

      fs.appendFileSync(
        logFile,
        JSON.stringify({ ...payload, simulated_failure: shouldFail, sent_at: new Date().toISOString() }) + '\n'
      );

      if (shouldFail) {
        return new Response(JSON.stringify({ name: 'internal_server_error', message: 'Simulated Resend outage' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ id: `re_test_${Date.now()}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return realFetch(input, init);
  };
}
