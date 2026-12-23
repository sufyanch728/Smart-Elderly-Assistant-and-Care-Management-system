// Reusable transactional email service. Two interchangeable providers:
//   - SMTP via nodemailer (chosen when SMTP_HOST is set), e.g. Gmail with an App Password.
//   - Resend (RESEND_API_KEY).
// Every email goes to the address passed by the caller (the requesting user's registered email);
// there is no fixed recipient. Credentials come strictly from backend environment variables and
// are never exposed to the frontend or written to logs/audit entries.
import { Resend } from 'resend';
import nodemailer from 'nodemailer';
import { config } from './config.js';

let cachedKey = '';
let cachedClient = null;
let cachedSmtpKey = '';
let cachedTransport = null;

function getClient() {
  if (!config.resendApiKey) return null;
  if (!cachedClient || cachedKey !== config.resendApiKey) {
    cachedClient = new Resend(config.resendApiKey);
    cachedKey = config.resendApiKey;
  }
  return cachedClient;
}

function getSmtpTransport() {
  const key = [config.smtpHost, config.smtpPort, config.smtpSecure, config.smtpUser, config.smtpPass].join('|');
  if (!cachedTransport || cachedSmtpKey !== key) {
    cachedTransport = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      // Keep the SMTP connection open between emails so each code is sent without a new login.
      pool: true,
      maxConnections: 3,
      secure: config.smtpSecure,
      auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });
    cachedSmtpKey = key;
  }
  return cachedTransport;
}

/** 'smtp' when SMTP_HOST is set, otherwise 'resend' when RESEND_API_KEY is set, else null. */
export function emailProvider() {
  if (config.smtpHost) return 'smtp';
  if (config.resendApiKey) return 'resend';
  return null;
}

export function isEmailConfigured() {
  const provider = emailProvider();
  if (!provider || !config.emailFrom) return false;
  if (provider === 'smtp' && config.smtpUser && !config.smtpPass) return false;
  return true;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildPasswordResetEmail({ name, code, expiresMinutes }) {
  const safeName = escapeHtml(name || 'there');
  const safeCode = escapeHtml(code);
  const minutes = Number(expiresMinutes) || 10;
  // Code in the subject so it is visible straight from the phone notification.
  const subject = `${code} is your Smart Elderly Care password reset code`;

  const text = [
    `Hello ${name || 'there'},`,
    '',
    'We received a request to reset the password for your Smart Elderly Care account.',
    '',
    `Your 6-digit password reset code is: ${code}`,
    '',
    `This code expires in ${minutes} minutes and can only be used once.`,
    '',
    'To reset your password:',
    '1. Return to the Smart Elderly Care sign-in page and open "Forgot password?".',
    '2. Enter your registered email address and the 6-digit code above.',
    '3. Choose and confirm a new password (at least 8 characters).',
    '',
    'If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.',
    '',
    '— Smart Elderly Care',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f7f5;font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#18332f;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f7f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border:1px solid #d4e0dc;border-radius:16px;overflow:hidden;">
            <tr>
              <td style="background-color:#18332f;padding:24px 32px;">
                <p style="margin:0;font-size:20px;font-weight:800;letter-spacing:-0.01em;color:#ffffff;">Smart Elderly Care</p>
                <p style="margin:4px 0 0;font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#d7eee7;">Password Reset</p>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#18332f;">Hello ${safeName},</p>
                <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#4a5d59;">
                  We received a request to reset the password for your Smart Elderly Care account. Use the one-time verification code below to set a new password.
                </p>
                <div style="margin:0 0 24px;padding:20px;background-color:#f4f7f5;border:1px solid #d4e0dc;border-radius:12px;text-align:center;">
                  <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#087f68;">One-Time Reset Code</p>
                  <p style="margin:0;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:0.28em;color:#18332f;">${safeCode}</p>
                </div>
                <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#18332f;">
                  <strong>This code expires in ${minutes} minutes</strong> and can only be used once.
                </p>
                <p style="margin:0 0 8px;font-size:14px;font-weight:700;color:#18332f;">How to reset your password:</p>
                <ol style="margin:0 0 24px;padding-left:20px;font-size:14px;line-height:1.65;color:#4a5d59;">
                  <li>Return to the Smart Elderly Care sign-in page and open <em>Forgot password?</em></li>
                  <li>Enter your registered email address and the 6-digit code above.</li>
                  <li>Enter and confirm a new password (at least 8 characters).</li>
                </ol>
                <div style="border-top:1px solid #d4e0dc;padding-top:18px;">
                  <p style="margin:0;font-size:13px;line-height:1.6;color:#4a5d59;">
                    If you did not request a password reset, you can safely ignore this email. Your account remains secure and your password will not be changed.
                  </p>
                </div>
              </td>
            </tr>
            <tr>
              <td style="background-color:#f4f7f5;padding:16px 32px;border-top:1px solid #d4e0dc;">
                <p style="margin:0;font-size:12px;color:#4a5d59;">
                  This is an automated security message from Smart Elderly Care. Please do not share this code with anyone.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

/**
 * Send a one-time password-reset code to `to` (the user's own registered address).
 * Throws if no provider is configured or the provider rejects delivery.
 */
export async function sendPasswordResetEmail({ to, name, code, expiresMinutes = 10 }) {
  if (!isEmailConfigured()) {
    const err = new Error('Email service is not configured');
    err.code = 'email_not_configured';
    throw err;
  }
  if (!to) {
    const err = new Error('Missing recipient address');
    err.code = 'email_no_recipient';
    throw err;
  }
  const { subject, text, html } = buildPasswordResetEmail({ name, code, expiresMinutes });

  if (emailProvider() === 'smtp') {
    try {
      const info = await getSmtpTransport().sendMail({
        from: config.emailFrom,
        to,
        subject,
        text,
        html,
        ...(config.emailReplyTo ? { replyTo: config.emailReplyTo } : {}),
      });
      if (Array.isArray(info?.rejected) && info.rejected.length) {
        const err = new Error('SMTP server rejected the recipient address');
        err.code = 'email_delivery_failed';
        throw err;
      }
      return { id: info?.messageId || null };
    } catch (e) {
      // Re-wrap so callers see one error shape; the message never contains the code.
      const err = new Error(e?.code === 'EAUTH'
        ? 'SMTP login failed (check SMTP_USER / SMTP_PASS; Gmail needs an App Password)'
        : (e?.message || 'SMTP delivery failed'));
      err.code = 'email_delivery_failed';
      throw err;
    }
  }

  const client = getClient();
  const payload = {
    from: config.emailFrom,
    to: [to],
    subject,
    text,
    html,
    ...(config.emailReplyTo ? { replyTo: config.emailReplyTo } : {}),
  };

  const result = await client.emails.send(payload);
  // Resend SDK returns { data, error } instead of throwing on API failures.
  if (result?.error) {
    const err = new Error(result.error.message || 'Email provider rejected the request');
    err.code = 'email_delivery_failed';
    throw err;
  }
  return { id: result?.data?.id || null };
}

/**
 * Send a general operational notification email (emergency alert, assignment, complaint update, etc.).
 * Returns honest delivery metadata: provider acceptance is NOT equivalent to verified inbox delivery.
 */
export async function sendNotificationEmail({ to, subject, title, message, priority = 'normal', referenceCode = '' }) {
  const provider = emailProvider();
  if (!isEmailConfigured()) {
    const err = new Error('Email service is not configured');
    err.code = 'email_not_configured';
    throw err;
  }
  if (!to) {
    const err = new Error('Missing recipient address');
    err.code = 'email_no_recipient';
    throw err;
  }

  const safeTitle = escapeHtml(title || subject);
  const safeMessage = escapeHtml(message || '');
  const safeRef = referenceCode ? escapeHtml(referenceCode) : '';
  const isEmergency = priority === 'emergency' || priority === 'urgent';
  const headerBg = isEmergency ? '#b93838' : '#18332f';
  const badgeText = isEmergency ? 'Emergency Priority Notice' : 'CareConnect Notification';

  const text = [
    title || subject,
    referenceCode ? `Reference: ${referenceCode}` : '',
    '',
    message || '',
    '',
    isEmergency
      ? 'Important: This automated alert does not replace local emergency services. Call emergency services directly in a life-threatening emergency.'
      : 'Log in to CareConnect to view details and respond.',
    '',
    '— Smart Elderly Care',
  ].filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${escapeHtml(subject)}</title></head>
  <body style="margin:0;padding:0;background-color:#f4f7f5;font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#18332f;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f7f5;padding:28px 16px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border:1px solid #d4e0dc;border-radius:16px;overflow:hidden;">
          <tr><td style="background-color:${headerBg};padding:22px 28px;">
            <p style="margin:0;font-size:19px;font-weight:800;color:#ffffff;">Smart Elderly Care</p>
            <p style="margin:4px 0 0;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#f4f7f5;">${badgeText}</p>
          </td></tr>
          <tr><td style="padding:28px;">
            <h1 style="margin:0 0 12px;font-size:20px;color:#18332f;">${safeTitle}</h1>
            ${safeRef ? `<p style="margin:0 0 14px;font-size:13px;font-weight:700;color:#087f68;">Reference: ${safeRef}</p>` : ''}
            <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#4a5d59;">${safeMessage}</p>
            <div style="border-top:1px solid #d4e0dc;padding-top:16px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#4a5d59;">
                ${isEmergency
                  ? 'Note: An automated notification is not equivalent to contacting emergency services. Call emergency services directly in a life-threatening emergency.'
                  : 'Sign in to CareConnect to view the full record and manage your notification preferences.'}
              </p>
            </div>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;

  if (provider === 'smtp') {
    try {
      const info = await getSmtpTransport().sendMail({
        from: config.emailFrom,
        to,
        subject,
        text,
        html,
        ...(config.emailReplyTo ? { replyTo: config.emailReplyTo } : {}),
      });
      if (Array.isArray(info?.rejected) && info.rejected.length) {
        const err = new Error('SMTP server rejected recipient');
        err.code = 'email_delivery_failed';
        throw err;
      }
      return {
        provider: 'smtp',
        accepted: true,
        messageId: info?.messageId || null,
        note: 'Accepted by SMTP server (inbox delivery not independently verified)',
      };
    } catch (e) {
      const err = new Error(e?.code === 'EAUTH'
        ? 'SMTP authentication failed'
        : (e?.message || 'SMTP send failed'));
      err.code = 'email_delivery_failed';
      throw err;
    }
  }

  const client = getClient();
  const result = await client.emails.send({
    from: config.emailFrom,
    to: [to],
    subject,
    text,
    html,
    ...(config.emailReplyTo ? { replyTo: config.emailReplyTo } : {}),
  });
  if (result?.error) {
    const err = new Error(result.error.message || 'Email provider rejected request');
    err.code = 'email_delivery_failed';
    throw err;
  }
  return {
    provider: 'resend',
    accepted: true,
    messageId: result?.data?.id || null,
    note: 'Accepted by email provider (inbox delivery not independently verified)',
  };
}
