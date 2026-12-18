'use client';

import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, Lock } from 'lucide-react';

import { useI18n } from '@/lib/hooks/use-i18n';
import { supabaseBrowser } from '@/lib/auth/supabase-browser';

import './login-card.css';

/** Choose a new password after following a reset link. */
export function UpdatePasswordCard() {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const supabase = supabaseBrowser();
    if (!supabase || busy) return;
    setBusy(true);
    setError(null);
    const { error: failure } = await supabase.auth.updateUser({ password });
    if (failure) {
      setBusy(false);
      setError(
        failure.code === 'weak_password'
          ? t('auth.weakPassword')
          : failure.code === 'same_password'
            ? t('auth.samePassword')
            : t('auth.linkExpired'),
      );
      return;
    }
    window.location.assign('/');
  };

  return (
    <div className="sz-auth-page" data-testid="auth-update-password">
      <div className="sz-auth-card is-sign-in sz-auth-card-single">
        <div className="sz-auth-forms">
          <div className="sz-auth-pane">
            <form className="sz-auth-form" onSubmit={submit}>
              <h1>{t('auth.newPasswordTitle')}</h1>
              <p className="sz-auth-sub">{t('auth.newPasswordSubtitle')}</p>
              <label className="sz-auth-field">
                <span className="sz-auth-field-icon" aria-hidden="true">
                  <Lock className="size-4" />
                </span>
                <span className="sz-auth-field-body">
                  <span className="sz-auth-field-label">{t('auth.passwordHint')}</span>
                  <span className="sz-auth-password">
                    <input
                      type={shown ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={8}
                      required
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
                </span>
              </label>
              {error ? (
                <p role="alert" className="sz-auth-notice is-error">
                  {error}
                </p>
              ) : null}
              <button type="submit" className="sz-auth-primary" disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('auth.savePassword')}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
