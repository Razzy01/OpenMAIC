'use client';

import { useState, type FormEvent } from 'react';
import { Coins, Gift, Loader2 } from 'lucide-react';

import {
  redeemCreditCode,
  type CreditAction,
  type CreditHistoryEntry,
  type RedeemAnswer,
} from '@/lib/credits/client';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';

import { useCredits } from './credits-context';
import { CreditsStore, PaymentResult, PaymentsList, PlanSummary } from './credits-store';

/** The page's id in the rail, and in `/workspace?view=`. */
export const WORKSPACE_CREDITS_VIEW = 'credits';

const ACTIONS: readonly CreditAction[] = ['classroom', 'visualise-video', 'visualise-lesson'];

type Translate = (key: string, values?: Record<string, string | number>) => string;

function actionLabel(action: string | null, t: Translate): string {
  switch (action) {
    case 'classroom':
      return t('credits.action.classroom');
    case 'visualise-video':
      return t('credits.action.video');
    case 'visualise-lesson':
      return t('credits.action.lesson');
    default:
      return t('credits.action.other');
  }
}

function historyLabel(item: CreditHistoryEntry, t: Translate): string {
  if (item.entry === 'hold')
    return t('credits.history.used', { action: actionLabel(item.action, t) });
  if (item.entry === 'release') {
    return t('credits.history.refunded', { action: actionLabel(item.action, t) });
  }
  switch (item.source) {
    case 'starter':
      return t('credits.history.welcome');
    case 'bonus':
      return item.code
        ? t('credits.history.bonus', { code: item.code })
        : t('credits.history.added');
    case 'purchase':
      return t('credits.history.purchase');
    case 'plan':
      return t('credits.history.plan');
    default:
      return item.note || t('credits.history.added');
  }
}

function redeemMessage(answer: RedeemAnswer, t: Translate): string {
  if (answer.ok) return t('credits.redeem.added', { count: answer.credits });
  switch (answer.reason) {
    case 'unknown':
      return t('credits.redeem.unknown');
    case 'expired':
      return t('credits.redeem.expired');
    case 'used-up':
      return t('credits.redeem.usedUp');
    case 'already-redeemed':
      return t('credits.redeem.already');
    case 'rate-limited':
      return t('credits.redeem.tooMany');
    default:
      return t('credits.redeem.failed');
  }
}

function formatDate(iso: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * The Credits page: what the student has, their monthly plan, the plans and
 * top-up packs on sale (paid on Pesepay), what things cost, a box for bonus
 * codes, what changed recently and their payments.
 */
export function WorkspaceCreditsPage() {
  const { t, locale } = useI18n();
  const { state, refresh } = useCredits();
  const [code, setCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [answer, setAnswer] = useState<RedeemAnswer | null>(null);

  const redeem = async (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim() || redeeming) return;
    setRedeeming(true);
    setAnswer(null);
    const result = await redeemCreditCode(code);
    setRedeeming(false);
    setAnswer(result);
    if (result.ok) {
      setCode('');
      refresh();
    }
  };

  const ready = state?.enabled ? state : null;

  return (
    <main
      data-testid="workspace-credits-page"
      aria-label={t('credits.navLabel')}
      className="ws-canvas ws-page relative flex min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto w-full max-w-[760px] px-4 pb-16 pt-4 sm:px-6 md:pt-10 lg:px-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="ws-page-title min-w-0">{t('credits.navLabel')}</h1>
        </header>

        <div className="mt-6 empty:hidden">
          <PaymentResult onSettled={refresh} />
        </div>

        {!ready ? (
          <div className="ws-page-empty">
            <Loader2 className="mx-auto size-5 animate-spin" aria-hidden="true" />
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-6">
            <section
              data-testid="credits-balance"
              className="rounded-2xl bg-[#022b42] px-6 py-5 text-white shadow-sm"
            >
              <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#7fe0d0]">
                {t('credits.balanceTitle')}
              </p>
              <p className="mt-1 flex items-baseline gap-2">
                <Coins className="size-6 self-center text-[#f5d65b]" aria-hidden="true" />
                <span className="text-[40px] font-bold leading-none tabular-nums">
                  {ready.balance.total}
                </span>
                <span className="text-[14px] text-white/70">{t('credits.unit')}</span>
              </p>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-white/75">
                {ready.balance.plan > 0 && (
                  <span>{t('credits.planPart', { count: ready.balance.plan })}</span>
                )}
                {ready.balance.topup > 0 && (
                  <span>{t('credits.topupPart', { count: ready.balance.topup })}</span>
                )}
                {ready.balance.nextExpiry && ready.balance.topup > 0 && (
                  <span>
                    {t('credits.nextExpiry', {
                      date: formatDate(ready.balance.nextExpiry, locale),
                    })}
                  </span>
                )}
                {ready.balance.held > 0 && (
                  <span>{t('credits.held', { count: ready.balance.held })}</span>
                )}
              </div>
            </section>

            <PlanSummary plan={ready.plan} />
            <CreditsStore store={ready.store} plan={ready.plan} />

            <section className="flex flex-col gap-3">
              <h2 className="ws-section-title">{t('credits.pricesTitle')}</h2>
              <ul className="divide-y divide-[color:var(--ws-line)] rounded-xl border border-[color:var(--ws-line)] bg-[var(--ws-surface)]">
                {ACTIONS.map((action) => {
                  const price = ready.prices[action] ?? 0;
                  return (
                    <li
                      key={action}
                      className="flex items-center justify-between px-4 py-3 text-[13.5px]"
                    >
                      <span className="text-[color:var(--ws-ink)]">{actionLabel(action, t)}</span>
                      <span
                        className={cn(
                          'tabular-nums',
                          price > 0 ? 'text-[color:var(--ws-ink)]' : 'font-medium text-[#0ea28e]',
                        )}
                      >
                        {price > 0 ? t('credits.summary', { count: price }) : t('credits.free')}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">
                {t('credits.refundNote')}
              </p>
            </section>

            <section className="flex flex-col gap-3">
              <h2 className="ws-section-title">{t('credits.redeem.title')}</h2>
              <form onSubmit={redeem} className="flex flex-wrap items-center gap-2">
                <label className="ws-page-search flex-1">
                  <Gift className="size-4 shrink-0" aria-hidden="true" />
                  <input
                    data-testid="credits-code"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    placeholder={t('credits.redeem.placeholder')}
                    aria-label={t('credits.redeem.placeholder')}
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={40}
                    className="min-w-0 flex-1 bg-transparent uppercase outline-none"
                  />
                </label>
                <button
                  type="submit"
                  data-testid="credits-redeem"
                  disabled={!code.trim() || redeeming}
                  className="ws-page-btn ws-page-btn-primary"
                >
                  {redeeming && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  {t('credits.redeem.button')}
                </button>
              </form>
              {answer && (
                <p
                  role="status"
                  data-testid="credits-redeem-result"
                  className={cn(
                    'text-[13px]',
                    answer.ok ? 'text-[#0ea28e]' : 'text-red-600 dark:text-red-400',
                  )}
                >
                  {redeemMessage(answer, t)}
                </p>
              )}
              <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">
                {t('credits.redeem.hint')}
              </p>
            </section>

            <section className="flex flex-col gap-3">
              <h2 className="ws-section-title">{t('credits.historyTitle')}</h2>
              {ready.history.length === 0 ? (
                <p className="text-[13px] text-[color:var(--ws-ink-mute)]">
                  {t('credits.historyEmpty')}
                </p>
              ) : (
                <ul
                  data-testid="credits-history"
                  className="divide-y divide-[color:var(--ws-line)] rounded-xl border border-[color:var(--ws-line)] bg-[var(--ws-surface)]"
                >
                  {ready.history.map((item) => (
                    <li key={item.id} className="flex items-center gap-3 px-4 py-3 text-[13px]">
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[color:var(--ws-ink)]">
                          {historyLabel(item, t)}
                        </span>
                        {item.subject && (
                          <span className="truncate text-[12px] text-[color:var(--ws-ink-mute)]">
                            {item.subject}
                          </span>
                        )}
                      </span>
                      {item.pending && (
                        <span
                          className="shrink-0 rounded-full bg-[var(--ws-accent-wash)] px-2 py-0.5 text-[11px] font-medium text-[color:var(--ws-ink-mute)]"
                          title={t('credits.history.pendingHint')}
                        >
                          {t('credits.history.pending')}
                        </span>
                      )}
                      <span className="shrink-0 text-[12px] text-[color:var(--ws-ink-mute)]">
                        {formatDate(item.at, locale)}
                      </span>
                      <span
                        className={cn(
                          'w-14 shrink-0 text-right font-medium tabular-nums',
                          item.delta >= 0 ? 'text-[#0ea28e]' : 'text-[color:var(--ws-ink)]',
                        )}
                      >
                        {item.delta > 0 ? `+${item.delta}` : item.delta}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <PaymentsList payments={ready.payments} />
          </div>
        )}
      </div>
    </main>
  );
}
