import React, { useEffect, useId, useRef, useState } from 'react';
import { api, post } from '../api.js';
import { BrandLogo } from './BrandLogo.jsx';
import elderlyCareIllustration from '../assets/elderly-care-illustration.jpg';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isValidEmail = (value) => EMAIL_RE.test(String(value || '').trim());
// Reset codes may be pasted with spaces or dashes ("ABCD EFGH"); send only the code characters.
const normalizeCode = (value) => String(value || '').replace(/[\s-]+/g, '').toUpperCase();

function Spinner() {
  return (
    <svg
      className="h-5 w-5 animate-spin motion-reduce:animate-none shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3"
      />
      <path
        className="opacity-90"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}

function EyeIcon({ open }) {
  if (open) {
    return (
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17.94 17.94A10.94 10.94 0 0112 20c-6.5 0-10-8-10-8a18.45 18.45 0 015.06-5.94" />
        <path d="M9.9 4.24A10.94 10.94 0 0112 4c6.5 0 10 8 10 8a18.5 18.5 0 01-2.16 3.19" />
        <path d="M14.12 14.12a3 3 0 11-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </svg>
    );
  }
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s3.5-8 11-8 11 8 11 8-3.5 8-11 8S1 12 1 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function AlertIcon({ tone }) {
  if (tone === 'success') {
    return (
      <svg className="h-5 w-5 shrink-0 mt-0.5 text-success" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    );
  }
  if (tone === 'warning') {
    return (
      <svg className="h-5 w-5 shrink-0 mt-0.5 text-amber-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
        <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
      </svg>
    );
  }
  return (
    <svg className="h-5 w-5 shrink-0 mt-0.5 text-danger" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg className="h-4 w-4 shrink-0 text-brand-teal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0110 0v4" />
    </svg>
  );
}

function TrustIcon({ kind }) {
  if (kind === 'shield') {
    return (
      <svg className="h-5 w-5 text-brand-mint" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    );
  }
  if (kind === 'users') {
    return (
      <svg className="h-5 w-5 text-brand-mint" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 00-3-3.87" />
        <path d="M16 3.13a4 4 0 010 7.75" />
      </svg>
    );
  }
  return (
    <svg className="h-5 w-5 text-brand-mint" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function TextField({
  label,
  type = 'text',
  value,
  onChange,
  error,
  hint,
  required = false,
  autoComplete,
  placeholder,
  disabled = false,
  name,
  autoFocus = false,
  ...inputProps
}) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = [hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div>
      <label htmlFor={id} className="label text-[15px]">
        {label}
        {required && <span className="text-danger ml-1" aria-hidden="true">*</span>}
      </label>
      <input
        {...inputProps}
        id={id}
        name={name}
        type={type}
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={`input ${error ? 'border-danger focus:border-danger focus:ring-danger/20' : ''}`}
      />
      {hint && !error && (
        <p id={hintId} className="mt-1.5 text-sm text-brand-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="mt-1.5 text-sm font-semibold text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  error,
  hint,
  required = false,
  autoComplete,
  placeholder,
  disabled = false,
  name = 'password',
}) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const [visible, setVisible] = useState(false);
  const describedBy = [hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div>
      <label htmlFor={id} className="label text-[15px]">
        {label}
        {required && <span className="text-danger ml-1" aria-hidden="true">*</span>}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          className={`input pr-12 ${error ? 'border-danger focus:border-danger focus:ring-danger/20' : ''}`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          disabled={disabled}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-brand-muted hover:text-brand-forest hover:bg-brand-canvas transition-colors disabled:opacity-50"
        >
          <EyeIcon open={visible} />
        </button>
      </div>
      {hint && !error && (
        <p id={hintId} className="mt-1.5 text-sm text-brand-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="mt-1.5 text-sm font-semibold text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function SelectField({ label, value, onChange, options, disabled = false, name }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label text-[15px]">
        {label}
      </label>
      <select
        id={id}
        name={name}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className="input"
      >
        {options.map((opt) => {
          const val = opt.value ?? opt;
          const text = opt.label ?? opt;
          return (
            <option key={val} value={val}>
              {text}
            </option>
          );
        })}
      </select>
    </div>
  );
}

const RESET_STEPS = ['Email', 'Verify code', 'New password'];
const RESET_MAX_TRIES = 5;
const RESEND_COOLDOWN_SECONDS = 30;

// "1 Email — 2 Verify code — 3 New password", current step highlighted (teal), done steps ticked.
function ResetSteps({ step }) {
  return (
    <ol className="mb-6 grid grid-cols-3 gap-2" aria-label="Password reset steps">
      {RESET_STEPS.map((label, i) => {
        const n = i + 1;
        const state = n < step ? 'done' : n === step ? 'current' : 'todo';
        return (
          <li
            key={label}
            className="relative flex min-w-0 flex-col items-center gap-1.5 text-center"
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span
              className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-extrabold ${
                state === 'current'
                  ? 'border-primary bg-primary text-white'
                  : state === 'done'
                  ? 'border-primary bg-brand-mint text-brand-forest'
                  : 'border-brand-border bg-white text-brand-muted'
              }`}
            >
              {state === 'done' ? '✓' : n}
            </span>
            <span
              className={`text-xs sm:text-sm font-bold leading-tight ${
                state === 'current' ? 'text-brand-forest' : 'text-brand-muted'
              }`}
            >
              <span className="sr-only">Step {n}: </span>
              {label}
              {state === 'done' && <span className="sr-only"> (done)</span>}
            </span>
            {n < RESET_STEPS.length && (
              <span
                aria-hidden="true"
                className={`absolute left-[calc(50%+1.25rem)] right-[calc(-50%+1.25rem)] top-4 h-0.5 rounded ${n < step ? 'bg-primary' : 'bg-brand-border'}`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function NoticeBanner({ message, tone = 'info' }) {
  if (!message) return null;
  const styles =
    tone === 'error'
      ? 'bg-red-50 border-red-200 text-red-900'
      : tone === 'success'
      ? 'bg-brand-mint/55 border-brand-teal/30 text-brand-forest'
      : 'bg-amber-50 border-amber-200 text-amber-950';

  return (
    <div
      className={`mb-5 flex items-start gap-2.5 rounded-xl border px-4 py-3.5 text-[15px] font-medium leading-snug ${styles}`}
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
    >
      <AlertIcon tone={tone} />
      <span>{message}</span>
    </div>
  );
}

const TRUST_HIGHLIGHTS = [
  { icon: 'shield', label: 'Role-protected care access' },
  { icon: 'users', label: 'Families & care teams in sync' },
  { icon: 'clock', label: 'Daily reminders & timely alerts' },
];

export function AuthPage({ onLogin, notice = '' }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    role: 'elderly',
    address: '',
    specialization: '',
  });
  const [code, setCode] = useState('');
  // 3-step password reset: 1 email -> 2 verify code (server) -> 3 new password.
  const [resetStep, setResetStep] = useState(1);
  const [resetTicket, setResetTicket] = useState('');
  const [wrongTries, setWrongTries] = useState(0);
  const [resendIn, setResendIn] = useState(0);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [needsAdmin, setNeedsAdmin] = useState(false);
  const [authMode, setAuthMode] = useState('legacy');
  const [banner, setBanner] = useState(notice ? { text: notice, tone: 'warning' } : null);
  const [errors, setErrors] = useState({});
  const [busyAction, setBusyAction] = useState(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const t = setTimeout(() => setResendIn((v) => v - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  // Back to step 1 with nothing from the previous attempt kept (code, ticket, passwords).
  const restartReset = () => {
    setResetStep(1);
    setCode('');
    setResetTicket('');
    setWrongTries(0);
    setConfirmPassword('');
    setForm((prev) => ({ ...prev, password: '' }));
  };

  useEffect(() => {
    let active = true;
    api('/api/auth/setup-status')
      .then((d) => {
        if (!active) return;
        setNeedsAdmin(!!d.needs_admin);
        if (d.auth_mode) setAuthMode(d.auth_mode);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mode]);

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  };

  const switchMode = (nextMode, keepBanner = false) => {
    setMode(nextMode);
    setErrors({});
    if (!keepBanner) setBanner(null);
    if (nextMode === 'forgot' || mode === 'forgot') restartReset();
    if (nextMode === 'forgot' || nextMode === 'register' || nextMode === 'verify') {
      setForm((prev) => ({ ...prev, password: '' }));
      setConfirmPassword('');
    }
  };

  async function runAction(actionName, fn) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusyAction(actionName);
    try {
      await fn();
    } finally {
      submittingRef.current = false;
      setBusyAction(null);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    const nextErrors = {};
    const email = form.email.trim();
    if (!email) nextErrors.email = 'Please enter your email address.';
    else if (!isValidEmail(email)) nextErrors.email = 'Please enter a valid email address.';
    if (!form.password) nextErrors.password = 'Please enter your password.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      setBanner(null);
      return;
    }

    setErrors({});
    setBanner(null);
    await runAction('login', async () => {
      try {
        const d = await post('/api/auth/login', { email, password: form.password });
        onLogin(d.user);
      } catch (err) {
        if (/verify your email/i.test(err.message)) {
          setBanner({ text: err.message, tone: 'warning' });
          setVerifyCode('');
          setMode('verify');
        } else {
          setBanner({ text: err.message, tone: 'error' });
        }
      }
    });
  }

  async function handleRegister(e) {
    e.preventDefault();
    const nextErrors = {};
    const name = form.name.trim();
    const email = form.email.trim();
    if (!name) nextErrors.name = 'Please enter your full name.';
    if (!email) nextErrors.email = 'Please enter your email address.';
    else if (!isValidEmail(email)) nextErrors.email = 'Please enter a valid email address.';
    if (!form.password) nextErrors.password = 'Please create a password.';
    else if (form.password.length < 8) nextErrors.password = 'Password must be at least 8 characters.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      setBanner(null);
      return;
    }

    setErrors({});
    setBanner(null);
    await runAction('register', async () => {
      try {
        const d = await post('/api/auth/register', { ...form, name, email });
        setBanner({ text: d.message, tone: 'success' });
        setForm((prev) => ({ ...prev, password: '' }));
        if (d.requires_email_verification) {
          setVerifyCode('');
          setMode('verify');
        } else {
          setMode('login');
        }
      } catch (err) {
        setBanner({ text: err.message, tone: 'error' });
      }
    });
  }

  async function handleVerifyEmail(e) {
    e.preventDefault();
    const nextErrors = {};
    const email = form.email.trim();
    if (!email) nextErrors.email = 'Please enter your email address.';
    else if (!isValidEmail(email)) nextErrors.email = 'Please enter a valid email address.';
    if (!verifyCode.trim()) nextErrors.verifyCode = 'Please enter the 6-digit verification code from your email.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      setBanner(null);
      return;
    }

    setErrors({});
    setBanner(null);
    await runAction('verify', async () => {
      try {
        const d = await post('/api/auth/verify-email', { email, token: verifyCode.trim() });
        setBanner({ text: d.message, tone: 'success' });
        setVerifyCode('');
        setMode('login');
      } catch (err) {
        setBanner({ text: err.message, tone: 'error' });
      }
    });
  }

  async function handleResendVerification() {
    const email = form.email.trim();
    if (!email || !isValidEmail(email)) {
      setErrors({ email: 'Please enter a valid email address first.' });
      setBanner(null);
      return;
    }
    setErrors({});
    setBanner(null);
    await runAction('resend', async () => {
      try {
        const d = await post('/api/auth/resend-verification', { email });
        setBanner({ text: d.message, tone: 'success' });
      } catch (err) {
        setBanner({ text: err.message, tone: 'error' });
      }
    });
  }

  // Step 1 (and "Resend code"): ask the server to email a 6-digit code (valid 10 minutes).
  async function sendResetCode({ resend = false } = {}) {
    const email = form.email.trim();
    if (!email) {
      setErrors({ email: 'Please enter your email address.' });
      setBanner(null);
      return;
    }
    if (!isValidEmail(email)) {
      setErrors({ email: 'Please enter a valid email address.' });
      setBanner(null);
      return;
    }
    setErrors({});
    setBanner(null);
    await runAction(resend ? 'resend-code' : 'forgot', async () => {
      try {
        await post('/api/auth/forgot-password', { email });
        setCode('');
        setResetTicket('');
        setWrongTries(0);
        setResendIn(RESEND_COOLDOWN_SECONDS);
        setResetStep(2);
        setBanner({
          text: resend
            ? 'A new code was sent. Check your email and spam folder. Only the newest code works.'
            : 'Code sent. Check your email and spam folder.',
          tone: 'success',
        });
      } catch (err) {
        setBanner({ text: err.message, tone: 'error' });
      }
    });
  }

  function handleForgot(e) {
    e.preventDefault();
    sendResetCode();
  }

  // "I already have a code": go to Step 2 WITHOUT requesting a new code, so a code that an
  // administrator issued (or an earlier email) is not replaced. The server still verifies it.
  function enterExistingCode() {
    const email = form.email.trim();
    if (!email || !isValidEmail(email)) {
      setErrors({ email: email ? 'Please enter a valid email address.' : 'Please enter your email address first.' });
      setBanner(null);
      return;
    }
    setErrors({});
    setCode('');
    setResetTicket('');
    setWrongTries(0);
    setResendIn(0);
    setResetStep(2);
    setBanner({ text: 'Enter the 6-digit code you were given.', tone: 'info' });
  }

  // Step 2: the server checks the code; only a verified code opens step 3.
  async function handleVerifyResetCode(e) {
    e.preventDefault();
    const cleanCode = normalizeCode(code);
    if (!cleanCode) {
      setErrors({ code: 'Please enter the 6-digit reset code from your email.' });
      return;
    }
    if (!/^\d{6}$/.test(cleanCode)) {
      setErrors({ code: 'The reset code is 6 numbers. Please check the latest email and try again.' });
      return;
    }
    setErrors({});
    setBanner(null);
    await runAction('verify-code', async () => {
      try {
        const d = await post('/api/auth/verify-reset-code', { email: form.email.trim(), reset_code: cleanCode });
        setResetTicket(d.reset_ticket || '');
        setResetStep(3);
        setBanner({ text: 'Code verified. Now choose your new password.', tone: 'success' });
      } catch (err) {
        const tries = wrongTries + 1;
        setWrongTries(tries);
        if (err.code === 'attempts_exceeded' || (err.code !== 'rate_limited' && tries >= RESET_MAX_TRIES)) {
          restartReset();
          setBanner({
            text: 'Too many wrong codes. That code has been cancelled. Please request a new code.',
            tone: 'error',
          });
          return;
        }
        setErrors({ code: err.message || 'That code is not correct. Please try again.' });
      }
    });
  }

  // Step 3: new password. The server checks the code (or the single-use ticket) again.
  async function handleReset(e) {
    e.preventDefault();
    const nextErrors = {};
    if (!form.password) nextErrors.password = 'Please enter a new password.';
    else if (form.password.length < 8) nextErrors.password = 'Password must be at least 8 characters.';
    if (!confirmPassword) nextErrors.confirmPassword = 'Please confirm your new password.';
    else if (form.password !== confirmPassword) nextErrors.confirmPassword = 'Passwords do not match.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    setBanner(null);
    await runAction('reset', async () => {
      try {
        await post('/api/auth/reset-password', {
          email: form.email.trim(),
          reset_code: normalizeCode(code),
          ...(resetTicket ? { reset_ticket: resetTicket } : {}),
          password: form.password,
        });
        restartReset();
        setMode('login');
        setBanner({ text: 'Password changed. Please sign in.', tone: 'success' });
      } catch (err) {
        if (['expired_code', 'invalid_code', 'attempts_exceeded', 'invalid_otp'].includes(err.code)) {
          // The code is no longer valid on the server: start again from step 1.
          restartReset();
          setBanner({ text: err.message, tone: 'error' });
          return;
        }
        setBanner({ text: err.message, tone: 'error' });
      }
    });
  }

  const busy = busyAction !== null;
  const roleOptions = [
    { value: 'elderly', label: 'Elderly person' },
    { value: 'family', label: 'Family member' },
    { value: 'caregiver', label: 'Caregiver' },
    { value: 'coordinator', label: 'Coordinator' },
    ...(needsAdmin ? [{ value: 'admin', label: 'Admin (first account setup)' }] : []),
  ];

  const headingCopy = {
    login: {
      title: 'Welcome back',
      subtitle: 'Sign in to continue to your care dashboard.',
    },
    register: {
      title: 'Create your account',
      subtitle: 'Join Smart Elderly Care to coordinate support and stay connected.',
    },
    forgot: {
      title: 'Reset your password',
      subtitle: [
        "Enter your registered email address. We'll send you a 6-digit reset code.",
        'Enter the 6-digit code we sent to your email. It expires in 10 minutes.',
        'Choose a new password for your account.',
      ][resetStep - 1],
    },
    verify: {
      title: 'Verify your email',
      subtitle: 'Enter the 6-digit verification code sent to your email address.',
    },
  }[mode];

  return (
    <div className="min-h-screen overflow-x-hidden bg-brand-canvas lg:grid lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
      {/* Desktop brand & illustration panel */}
      <aside
        className="hidden lg:flex lg:flex-col lg:justify-between bg-brand-forest text-white px-12 py-10 xl:px-16 xl:py-12"
        aria-label="Smart Elderly Care overview"
      >
        <div>
          <BrandLogo variant="full" theme="dark" size="md" />
        </div>

        <div className="my-8 max-w-xl">
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-brand-mint/10 shadow-elevated mb-8">
            <img
              src={elderlyCareIllustration}
              width="1152"
              height="864"
              decoding="async"
              alt="A smiling elderly person receiving kind, respectful assistance from a caregiver in a calm home setting"
              className="block w-full h-auto max-h-[340px] object-cover object-center"
            />
          </div>

          <h1 className="text-3xl xl:text-[2.25rem] font-extrabold leading-tight tracking-tight text-white">
            Care that connects. Support that matters.
          </h1>
          <p className="mt-4 text-base xl:text-[17px] leading-relaxed text-brand-mint/95">
            A connected care experience that brings elderly people, families, caregivers, and care teams together.
          </p>
        </div>

        <ul className="grid grid-cols-3 gap-4 border-t border-white/15 pt-6">
          {TRUST_HIGHLIGHTS.map((item) => (
            <li key={item.label} className="flex items-start gap-2.5 text-sm font-medium text-brand-mint">
              <span className="mt-0.5 shrink-0">
                <TrustIcon kind={item.icon} />
              </span>
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
      </aside>

      {/* Mobile compact brand banner */}
      <header className="lg:hidden bg-brand-forest text-white px-5 py-5">
        <BrandLogo variant="full" theme="dark" size="sm" showSubtitle={false} />
        <p className="mt-2.5 text-sm font-medium text-brand-mint leading-snug">
          Care that connects. Support that matters.
        </p>
      </header>

      {/* Authentication panel */}
      <main className="flex flex-col items-center justify-center px-4 py-8 sm:px-6 sm:py-12 lg:px-12">
        <div className="w-full max-w-[460px]">
          <div className="bg-white rounded-2xl border border-brand-border shadow-elevated p-6 sm:p-8">
            <div className="mb-6">
              <h2 className="text-2xl sm:text-[1.75rem] font-extrabold tracking-tight text-brand-forest">
                {headingCopy.title}
              </h2>
              <p className="mt-1.5 text-[15px] text-brand-muted leading-relaxed">
                {headingCopy.subtitle}
              </p>
            </div>

            {mode === 'forgot' && <ResetSteps step={resetStep} />}

            {banner && <NoticeBanner message={banner.text} tone={banner.tone} />}

            {mode === 'login' && (
              <form onSubmit={handleLogin} noValidate className="space-y-4">
                <TextField
                  label="Email address"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={form.email}
                  onChange={(e) => setField('email', e.target.value)}
                  error={errors.email}
                  disabled={busy}
                  required
                />
                <PasswordField
                  label="Password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={form.password}
                  onChange={(e) => setField('password', e.target.value)}
                  error={errors.password}
                  disabled={busy}
                  required
                />

                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode('forgot')}
                    className="text-sm font-semibold text-primary hover:text-brand-teal-dark underline-offset-4 hover:underline disabled:opacity-50 py-1"
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary w-full text-base"
                >
                  {busyAction === 'login' ? (
                    <>
                      <Spinner />
                      <span>Signing in…</span>
                    </>
                  ) : (
                    'Sign In'
                  )}
                </button>

                <div className="pt-4 mt-2 border-t border-brand-border text-center text-[15px] text-brand-muted">
                  New to Smart Elderly Care?{' '}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode('register')}
                    className="font-bold text-primary hover:text-brand-teal-dark underline-offset-4 hover:underline disabled:opacity-50"
                  >
                    Create an account
                  </button>
                </div>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegister} noValidate className="space-y-4">
                <TextField
                  label="Full name"
                  name="name"
                  autoComplete="name"
                  placeholder="Your full name"
                  value={form.name}
                  onChange={(e) => setField('name', e.target.value)}
                  error={errors.name}
                  disabled={busy}
                  required
                />
                <TextField
                  label="Email address"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={form.email}
                  onChange={(e) => setField('email', e.target.value)}
                  error={errors.email}
                  disabled={busy}
                  required
                />
                <TextField
                  label="Phone number"
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  placeholder="Optional contact number"
                  value={form.phone}
                  onChange={(e) => setField('phone', e.target.value)}
                  disabled={busy}
                />
                <PasswordField
                  label="Password"
                  name="password"
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  hint="Use at least 8 characters."
                  value={form.password}
                  onChange={(e) => setField('password', e.target.value)}
                  error={errors.password}
                  disabled={busy}
                  required
                />
                <SelectField
                  label="Account role"
                  name="role"
                  value={form.role}
                  onChange={(e) => setField('role', e.target.value)}
                  options={roleOptions}
                  disabled={busy}
                />

                {needsAdmin && form.role === 'admin' && (
                  <p className="rounded-xl bg-brand-canvas border border-brand-border px-3.5 py-2.5 text-sm text-brand-muted">
                    No admin exists yet, so this first admin account can be created here. After that, new admins are assigned from User management.
                  </p>
                )}

                {form.role === 'elderly' && (
                  <TextField
                    label="Home address"
                    name="address"
                    autoComplete="street-address"
                    placeholder="Street, city"
                    value={form.address}
                    onChange={(e) => setField('address', e.target.value)}
                    disabled={busy}
                  />
                )}

                {form.role === 'coordinator' && (
                  <p className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-sm text-amber-950">
                    Coordinator accounts must be approved by an administrator before you can sign in and open the Coordinator Dashboard.
                  </p>
                )}

                {form.role === 'caregiver' && (
                  <div className="space-y-3">
                    <TextField
                      label="Specialization"
                      name="specialization"
                      placeholder="e.g., Home care, mobility support"
                      value={form.specialization}
                      onChange={(e) => setField('specialization', e.target.value)}
                      disabled={busy}
                    />
                    <p className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-sm text-amber-950">
                      Caregiver accounts must be approved by a coordinator or administrator before signing in.
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary w-full text-base"
                >
                  {busyAction === 'register' ? (
                    <>
                      <Spinner />
                      <span>Creating account…</span>
                    </>
                  ) : (
                    'Create account'
                  )}
                </button>

                <div className="pt-4 mt-2 border-t border-brand-border text-center text-[15px] text-brand-muted">
                  Already have an account?{' '}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode('login')}
                    className="font-bold text-primary hover:text-brand-teal-dark underline-offset-4 hover:underline disabled:opacity-50"
                  >
                    Sign in
                  </button>
                </div>
              </form>
            )}

            {mode === 'forgot' && (
              <div className="space-y-5">
                {resetStep === 1 && (
                  <form onSubmit={handleForgot} noValidate className="space-y-4">
                    <TextField
                      label="Email address"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      hint="Reset codes expire in 10 minutes. Check your spam folder if needed."
                      value={form.email}
                      onChange={(e) => setField('email', e.target.value)}
                      error={errors.email}
                      disabled={busy}
                      required
                    />
                    <button type="submit" disabled={busy} className="btn-primary w-full text-base">
                      {busyAction === 'forgot' ? (
                        <>
                          <Spinner />
                          <span>Sending code…</span>
                        </>
                      ) : (
                        'Request reset code'
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={enterExistingCode}
                      className="w-full min-h-[44px] text-sm font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                    >
                      I already have a code
                    </button>
                  </form>
                )}

                {resetStep === 2 && (
                  <form onSubmit={handleVerifyResetCode} noValidate className="space-y-4">
                    <p className="text-sm text-brand-muted">
                      Code sent to <b className="text-brand-forest break-all">{form.email.trim()}</b>
                    </p>
                    <TextField
                      label="Reset code"
                      name="reset_code"
                      autoComplete="one-time-code"
                      placeholder="Enter 6-digit code"
                      value={code}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      spellCheck={false}
                      onChange={(e) => {
                        // Digits only; a pasted "482 915" or "482-915" becomes "482915".
                        setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                        setErrors((prev) => (prev.code ? { ...prev, code: undefined } : prev));
                      }}
                      error={errors.code}
                      disabled={busy}
                      required
                    />
                    {wrongTries > 0 && wrongTries < RESET_MAX_TRIES && (
                      <p className="text-sm font-medium text-brand-muted" aria-live="polite">
                        {RESET_MAX_TRIES - wrongTries} {RESET_MAX_TRIES - wrongTries === 1 ? 'try' : 'tries'} left before this code is cancelled.
                      </p>
                    )}
                    <button type="submit" disabled={busy} className="btn-primary w-full text-base">
                      {busyAction === 'verify-code' ? (
                        <>
                          <Spinner />
                          <span>Checking code…</span>
                        </>
                      ) : (
                        'Verify code'
                      )}
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <button
                        type="button"
                        disabled={busy || resendIn > 0}
                        onClick={() => sendResetCode({ resend: true })}
                        className="min-h-[44px] font-bold text-primary hover:text-brand-teal-dark underline-offset-4 hover:underline disabled:opacity-50 disabled:no-underline"
                      >
                        {busyAction === 'resend-code'
                          ? 'Sending…'
                          : resendIn > 0
                          ? `Resend code (${resendIn}s)`
                          : 'Resend code'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          restartReset();
                          setBanner(null);
                          setErrors({});
                        }}
                        className="min-h-[44px] font-semibold text-brand-muted hover:text-brand-forest underline-offset-4 hover:underline disabled:opacity-50"
                      >
                        Use a different email
                      </button>
                    </div>
                  </form>
                )}

                {resetStep === 3 && (
                  <form onSubmit={handleReset} noValidate className="space-y-4">
                    <PasswordField
                      label="New password"
                      name="new_password"
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                      hint="Use at least 8 characters."
                      value={form.password}
                      onChange={(e) => setField('password', e.target.value)}
                      error={errors.password}
                      disabled={busy}
                      required
                    />
                    <PasswordField
                      label="Confirm new password"
                      name="confirm_password"
                      autoComplete="new-password"
                      placeholder="Re-enter your new password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        setErrors((prev) =>
                          prev.confirmPassword ? { ...prev, confirmPassword: undefined } : prev
                        );
                      }}
                      error={errors.confirmPassword}
                      disabled={busy}
                      required
                    />
                    <button type="submit" disabled={busy} className="btn-primary w-full text-base">
                      {busyAction === 'reset' ? (
                        <>
                          <Spinner />
                          <span>Resetting password…</span>
                        </>
                      ) : (
                        'Reset password'
                      )}
                    </button>
                  </form>
                )}

                <div className="pt-4 border-t border-brand-border text-center">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode('login')}
                    className="text-[15px] font-bold text-primary hover:text-brand-teal-dark underline-offset-4 hover:underline disabled:opacity-50"
                  >
                    Back to sign in
                  </button>
                </div>
              </div>
            )}

            {mode === 'verify' && (
              <form onSubmit={handleVerifyEmail} noValidate className="space-y-4">
                <TextField
                  label="Email address"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={form.email}
                  onChange={(e) => setField('email', e.target.value)}
                  error={errors.email}
                  disabled={busy}
                  required
                />
                <TextField
                  label="6-digit verification code"
                  name="verify_code"
                  autoComplete="one-time-code"
                  placeholder="Enter 6-digit code"
                  value={verifyCode}
                  onChange={(e) => {
                    setVerifyCode(e.target.value);
                    setErrors((prev) => (prev.verifyCode ? { ...prev, verifyCode: undefined } : prev));
                  }}
                  error={errors.verifyCode}
                  disabled={busy}
                  required
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary w-full text-base"
                >
                  {busyAction === 'verify' ? (
                    <>
                      <Spinner />
                      <span>Verifying…</span>
                    </>
                  ) : (
                    'Verify email'
                  )}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleResendVerification}
                  className="btn-light w-full text-base"
                >
                  {busyAction === 'resend' ? (
                    <>
                      <Spinner />
                      <span>Sending new code…</span>
                    </>
                  ) : (
                    'Resend verification code'
                  )}
                </button>
                <div className="pt-4 border-t border-brand-border text-center">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode('login')}
                    className="text-[15px] font-bold text-primary hover:text-brand-teal-dark underline-offset-4 hover:underline disabled:opacity-50"
                  >
                    Back to sign in
                  </button>
                </div>
              </form>
            )}
          </div>

          <p className="mt-5 flex items-center justify-center gap-2 text-center text-sm text-brand-muted">
            <LockIcon />
            <span>Protected by secure, server-verified sessions.</span>
          </p>
        </div>
      </main>
    </div>
  );
}

export default AuthPage;
