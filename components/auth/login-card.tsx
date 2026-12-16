'use client';

/**
 * The Studyzi sign-in card: one rounded card split in two, the form on one
 * side and a curved brand panel (logo, greeting, a glossy ball) on the other.
 * Switching between "Sign in" and "Create account" sweeps the brand panel
 * across the whole card and back out on the other side, revealing the other
 * form. On a phone the panel sits on top and the forms cross-fade below it.
 *
 * Talks to Supabase Auth from the browser (`lib/auth/supabase-browser.ts`); a
 * successful sign-in reloads into `next`, so the middleware sees the new
 * session cookie on the first request.
 */

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, Eye, EyeOff, Loader2, Lock, Mail, MailCheck, User } from 'lucide-react';

import { useI18n } from '@/lib/hooks/use-i18n';
import { useBrand } from '@/lib/brand/brand-context';
import { supabaseBrowser } from '@/lib/auth/supabase-browser';
import {
  safeNextPath,
  SESSION_LIVE_COOKIE,
  SESSION_ONLY_COOKIE,
  STUDY_LEVELS,
  supabaseAuthSettings,
  type StudyLevel,
} from '@/lib/auth/supabase-env';
import { cn } from '@/lib/utils/cn';

import './login-card.css';

type Mode = 'sign-in' | 'sign-up';
type Notice = { kind: 'error' | 'info'; text: string } | null;

const SWEEP_MS = 420;
const MIN_PASSWORD = 8;

/**
 * "Remember me" off: a persistent marker plus a browser-session cookie. When
 * the browser is restarted the session cookie is gone while the marker stays,
 * and the middleware signs the student out (`lib/auth/supabase-middleware.ts`).
 */
function rememberChoice(remember: boolean) {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  if (remember) {
    document.cookie = `${SESSION_ONLY_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
    document.cookie = `${SESSION_LIVE_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
  } else {
    document.cookie = `${SESSION_ONLY_COOKIE}=1; Max-Age=34560000; Path=/; SameSite=Lax${secure}`;
    document.cookie = `${SESSION_LIVE_COOKIE}=1; Path=/; SameSite=Lax${secure}`;
  }
}

function confirmUrl(next: string): string {
  const url = new URL('/auth/confirm', window.location.origin);
  url.searchParams.set('next', next);
  return url.toString();
}

function Field({
  icon,
  label,
  children,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <label className="sz-auth-field">
      <span className="sz-auth-field-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="sz-auth-field-body">
        <span className="sz-auth-field-label">{label}</span>
        {children}
      </span>
    </label>
  );
}

function PasswordInput({
  value,
  onChange,
  autoComplete,
  testId,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete: string;
  readonly testId: string;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  return (
    <span className="sz-auth-password">
      <input
        type={shown ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        required
        minLength={MIN_PASSWORD}
        data-testid={testId}
      />
      <button
        type="button"
        className="sz-auth-show"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? t('auth.hidePassword') : t('auth.showPassword')}
      >
        {shown ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        <span>{shown ? t('auth.hide') : t('auth.show')}</span>
      </button>
    </span>
  );
}

function GoogleButton({ next, disabled }: { readonly next: string; readonly disabled: boolean }) {
  const { t } = useI18n();
  if (!supabaseAuthSettings()?.google) return null;
  return (
    <>
      <div className="sz-auth-or">
        <span>{t('auth.or')}</span>
      </div>
      <button
        type="button"
        className="sz-auth-secondary"
        disabled={disabled}
        data-testid="auth-google"
        onClick={() =>
          void supabaseBrowser()?.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo: confirmUrl(next) },
          })
        }
      >
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
          <path
            fill="#EA4335"
            d="M12 10.2v3.9h5.5c-.24 1.4-1.7 4.1-5.5 4.1-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z"
          />
        </svg>
        {t('auth.google')}
      </button>
    </>
  );
}

export function LoginCard({
  next: rawNext,
  linkError,
}: {
  readonly next?: string | null;
  readonly linkError?: boolean;
}) {
  const { t } = useI18n();
  const brand = useBrand();
  const next = safeNextPath(rawNext);

  // `shown` is the form on screen; `panel` drives the brand panel's sweep.
  const [shown, setShown] = useState<Mode>('sign-in');
  const [panel, setPanel] = useState<'sign-in' | 'covering' | 'sign-up'>('sign-in');
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [level, setLevel] = useState<StudyLevel | null>(null);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(
    linkError ? { kind: 'error', text: t('auth.linkExpired') } : null,
  );
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);

  const switchTo = (mode: Mode) => {
    if (mode === shown || panel === 'covering') return;
    setNotice(null);
    setSentTo(null);
    setForgot(false);
    timers.current.forEach((id) => window.clearTimeout(id));
    setPanel('covering');
    timers.current = [
      window.setTimeout(() => setShown(mode), SWEEP_MS),
      window.setTimeout(() => setPanel(mode), SWEEP_MS + 40),
    ];
  };

  const supabase = supabaseBrowser();

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    setNotice(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      setNotice({
        kind: 'error',
        text:
          error.code === 'email_not_confirmed'
            ? t('auth.notConfirmed')
            : error.code === 'invalid_credentials'
              ? t('auth.wrongDetails')
              : t('auth.failed'),
      });
      return;
    }
    rememberChoice(remember);
    window.location.assign(next);
  };

  const signUp = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase || busy) return;
    if (!level) {
      setNotice({ kind: 'error', text: t('auth.pickLevel') });
      return;
    }
    setBusy(true);
    setNotice(null);
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { full_name: name.trim(), level },
        emailRedirectTo: confirmUrl(next),
      },
    });
    setBusy(false);
    if (error) {
      setNotice({
        kind: 'error',
        text: error.code === 'weak_password' ? t('auth.weakPassword') : t('auth.failed'),
      });
      return;
    }
    if (data.session) {
      window.location.assign(next);
      return;
    }
    setSentTo(email.trim());
  };

  const sendReset = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: confirmUrl('/auth/update-password'),
    });
    setBusy(false);
    if (error) {
      setNotice({ kind: 'error', text: t('auth.failed') });
      return;
    }
    setSentTo(email.trim());
  };

  const noticeLine = notice ? (
    <p
      role={notice.kind === 'error' ? 'alert' : 'status'}
      className={cn('sz-auth-notice', notice.kind === 'error' && 'is-error')}
      data-testid="auth-notice"
    >
      {notice.text}
    </p>
  ) : null;

  const sentScreen = sentTo ? (
    <div className="sz-auth-sent" data-testid="auth-check-email">
      <MailCheck className="size-9" aria-hidden="true" />
      <h2>{t('auth.checkEmailTitle')}</h2>
      <p>{t(forgot ? 'auth.resetSent' : 'auth.checkEmailBody', { email: sentTo })}</p>
      <button
        type="button"
        className="sz-auth-link"
        onClick={() => {
          setSentTo(null);
          setForgot(false);
          if (shown === 'sign-up') switchTo('sign-in');
        }}
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        {t('auth.backToSignIn')}
      </button>
    </div>
  ) : null;

  const signInForm = forgot ? (
    <form className="sz-auth-form" onSubmit={sendReset} data-testid="auth-forgot-form">
      <h1>{t('auth.forgotTitle')}</h1>
      <p className="sz-auth-sub">{t('auth.forgotSubtitle')}</p>
      <Field icon={<Mail className="size-4" />} label={t('auth.email')}>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
        />
      </Field>
      {noticeLine}
      <button type="submit" className="sz-auth-primary" disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {t('auth.sendReset')}
      </button>
      <button type="button" className="sz-auth-link" onClick={() => setForgot(false)}>
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        {t('auth.backToSignIn')}
      </button>
    </form>
  ) : (
    <form className="sz-auth-form" onSubmit={signIn} data-testid="auth-sign-in-form">
      <h1>{t('auth.signInTitle')}</h1>
      <p className="sz-auth-sub">{t('auth.signInSubtitle')}</p>
      <Field icon={<Mail className="size-4" />} label={t('auth.email')}>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
          data-testid="auth-email"
        />
      </Field>
      <Field icon={<Lock className="size-4" />} label={t('auth.password')}>
        <PasswordInput
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          testId="auth-password"
        />
      </Field>
      <div className="sz-auth-row">
        <label className="sz-auth-check">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          {t('auth.rememberMe')}
        </label>
        <button
          type="button"
          className="sz-auth-link"
          onClick={() => {
            setNotice(null);
            setForgot(true);
          }}
        >
          {t('auth.forgotPassword')}
        </button>
      </div>
      {noticeLine}
      <button type="submit" className="sz-auth-primary" disabled={busy} data-testid="auth-submit">
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {t('auth.signIn')}
      </button>
      <GoogleButton next={next} disabled={busy} />
      <p className="sz-auth-switch">
        {t('auth.noAccount')}{' '}
        <button type="button" onClick={() => switchTo('sign-up')} data-testid="auth-to-sign-up">
          {t('auth.signUp')}
        </button>
      </p>
    </form>
  );

  const signUpForm = (
    <form className="sz-auth-form" onSubmit={signUp} data-testid="auth-sign-up-form">
      <h1>{t('auth.signUpTitle')}</h1>
      <p className="sz-auth-sub">{t('auth.signUpSubtitle')}</p>
      <Field icon={<User className="size-4" />} label={t('auth.fullName')}>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          required
          maxLength={80}
          data-testid="auth-name"
        />
      </Field>
      <Field icon={<Mail className="size-4" />} label={t('auth.email')}>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
          data-testid="auth-sign-up-email"
        />
      </Field>
      <Field icon={<Lock className="size-4" />} label={t('auth.passwordHint')}>
        <PasswordInput
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          testId="auth-sign-up-password"
        />
      </Field>
      <fieldset className="sz-auth-level">
        <legend>{t('auth.levelQuestion')}</legend>
        <div role="radiogroup" aria-label={t('auth.levelQuestion')}>
          {STUDY_LEVELS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={level === value}
              className={cn('sz-auth-level-option', level === value && 'is-on')}
              onClick={() => setLevel(value)}
              data-testid={`auth-level-${value}`}
            >
              {t(value === 'o-level' ? 'auth.oLevel' : 'auth.aLevel')}
            </button>
          ))}
        </div>
      </fieldset>
      {noticeLine}
      <button
        type="submit"
        className="sz-auth-primary"
        disabled={busy}
        data-testid="auth-sign-up-submit"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {t('auth.createAccount')}
      </button>
      <GoogleButton next={next} disabled={busy} />
      <p className="sz-auth-switch">
        {t('auth.haveAccount')}{' '}
        <button type="button" onClick={() => switchTo('sign-in')} data-testid="auth-to-sign-in">
          {t('auth.signIn')}
        </button>
      </p>
    </form>
  );

  const greeting =
    shown === 'sign-in'
      ? { title: t('auth.welcomeBack'), tag: t('auth.welcomeTag'), body: t('auth.welcomeBody') }
      : { title: t('auth.helloFriend'), tag: t('auth.helloTag'), body: t('auth.helloBody') };

  return (
    <div className="sz-auth-page" data-testid="auth-page">
      <span className="sz-auth-bg-ball is-one" aria-hidden="true" />
      <span className="sz-auth-bg-ball is-two" aria-hidden="true" />
      <div className={cn('sz-auth-card', `is-${shown}`)} data-panel={panel}>
        <div className="sz-auth-forms">
          <div className="sz-auth-pane" key={`${shown}-${forgot}-${!!sentTo}`}>
            {sentScreen ?? (shown === 'sign-in' ? signInForm : signUpForm)}
          </div>
        </div>
        <div className="sz-auth-brand" aria-hidden={panel === 'covering'}>
          <div className="sz-auth-brand-inner">
            <div className="sz-auth-logo">
              <img src={brand.markSrc ?? brand.logoSrc} alt="" />
              <span>{brand.productName}</span>
            </div>
            <p className="sz-auth-greeting">{greeting.title}</p>
            <p className="sz-auth-tag">{greeting.tag}</p>
            <p className="sz-auth-body">{greeting.body}</p>
          </div>
          <span className="sz-auth-ball is-big" />
          <span className="sz-auth-ball is-small" />
        </div>
      </div>
    </div>
  );
}
