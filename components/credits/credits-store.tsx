'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, Loader2, Sparkles, X, XCircle } from 'lucide-react';

import {
  announceCreditsChanged,
  fetchPayment,
  formatPrice,
  startCheckout,
  type CheckoutRefusal,
  type PaymentSummary,
  type PlanStatus,
  type StoreProduct,
} from '@/lib/credits/client';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';

type Translate = (key: string, values?: Record<string, string | number>) => string;

const DAY_MS = 24 * 60 * 60 * 1000;

export function formatDay(iso: string, locale: string): string {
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

/** Whole days left until `iso`, at least 0. */
export function daysUntil(iso: string, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / DAY_MS));
}

function refusalMessage(reason: CheckoutRefusal, t: Translate): string {
  switch (reason) {
    case 'plan-active':
      return t('credits.store.renewLocked');
    case 'too-many':
      return t('credits.store.tooMany');
    case 'not-configured':
      return t('credits.store.notAvailable');
    case 'unknown-product':
      return t('credits.store.gone');
    default:
      return t('credits.store.startFailed');
  }
}

// ---- The student's plan -----------------------------------------------------------

export function PlanSummary({ plan }: { plan: PlanStatus }) {
  const { t, locale } = useI18n();
  if (plan.current) {
    const days = daysUntil(plan.current.endsAt);
    const soon = plan.current.renewable;
    return (
      <section
        data-testid="credits-plan"
        className={cn(
          'flex items-start gap-3 rounded-xl border px-4 py-3 text-[13px]',
          soon
            ? 'border-[#f5d65b]/70 bg-[#f5d65b]/10'
            : 'border-[color:var(--ws-line)] bg-[var(--ws-surface)]',
        )}
      >
        <CalendarClock
          className={cn('mt-0.5 size-4 shrink-0', soon ? 'text-[#c9a30f]' : 'text-[#0ea28e]')}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-[color:var(--ws-ink)]">
            {t('credits.store.currentPlan', { name: plan.current.name })}
          </p>
          <p className="mt-0.5 text-[color:var(--ws-ink-mute)]">
            {soon
              ? t('credits.store.endsSoon', {
                  count: days,
                  date: formatDay(plan.current.endsAt, locale),
                })
              : t('credits.store.endsOn', { date: formatDay(plan.current.endsAt, locale) })}
          </p>
        </div>
      </section>
    );
  }
  if (plan.ended) {
    return (
      <section
        data-testid="credits-plan-ended"
        className="flex items-start gap-3 rounded-xl border border-[#ee4623]/40 bg-[#ee4623]/5 px-4 py-3 text-[13px]"
      >
        <CalendarClock className="mt-0.5 size-4 shrink-0 text-[#ee4623]" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-[color:var(--ws-ink)]">
          {t('credits.store.ended', {
            name: plan.ended.name,
            date: formatDay(plan.ended.endedAt, locale),
          })}
        </p>
      </section>
    );
  }
  return null;
}

// ---- Plans and packs ----------------------------------------------------------------

function ProductCard({
  product,
  action,
  disabled,
  busy,
  highlighted,
  onBuy,
}: {
  product: StoreProduct;
  action: string;
  disabled: boolean;
  busy: boolean;
  highlighted: boolean;
  onBuy: () => void;
}) {
  const { t, locale } = useI18n();
  return (
    <li
      data-testid={`credits-product-${product.kind}`}
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-[var(--ws-surface)] px-4 py-4',
        highlighted ? 'border-[#12b8a1]' : 'border-[color:var(--ws-line)]',
      )}
    >
      <div className="flex flex-col gap-0.5">
        <p className="text-[14px] font-semibold text-[color:var(--ws-ink)]">{product.name}</p>
        <p className="text-[22px] font-bold leading-tight tabular-nums text-[color:var(--ws-ink)]">
          {formatPrice(product.priceCents, product.currency, locale)}
          {product.kind === 'plan' && product.periodDays && (
            <span className="ml-1 text-[12.5px] font-normal text-[color:var(--ws-ink-mute)]">
              {t('credits.store.perPeriod', { count: product.periodDays })}
            </span>
          )}
        </p>
        <p className="text-[13px] text-[color:var(--ws-ink)]">
          {product.kind === 'plan'
            ? t('credits.store.planCredits', { count: product.credits })
            : t('credits.summary', { count: product.credits })}
        </p>
        {product.description && (
          <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">{product.description}</p>
        )}
      </div>
      <button
        type="button"
        data-testid="credits-buy"
        disabled={disabled}
        onClick={onBuy}
        className="ws-page-btn ws-page-btn-primary mt-auto justify-center"
      >
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        {action}
      </button>
    </li>
  );
}

export function CreditsStore({ store, plan }: { store: StoreProduct[]; plan: PlanStatus }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plans = store.filter((product) => product.kind === 'plan');
  const packs = store.filter((product) => product.kind === 'pack');
  if (!store.length) return null;

  const planLocked = !!plan.current && !plan.current.renewable;
  const currentId = plan.current?.productId ?? plan.ended?.productId ?? null;

  const buy = async (product: StoreProduct) => {
    if (busy) return;
    setBusy(product.id);
    setError(null);
    const answer = await startCheckout(product.id);
    if (answer.ok) {
      // Pesepay's own checkout page; it sends the student back here.
      window.location.assign(answer.redirectUrl);
      return;
    }
    setBusy(null);
    setError(refusalMessage(answer.reason, t));
  };

  return (
    <>
      {plans.length > 0 && (
        <section className="flex flex-col gap-3" data-testid="credits-plans">
          <h2 className="ws-section-title">{t('credits.store.plansTitle')}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                highlighted={product.id === currentId}
                action={
                  product.id === plan.current?.productId
                    ? t('credits.store.renew')
                    : t('credits.store.choosePlan')
                }
                disabled={!!busy || planLocked}
                busy={busy === product.id}
                onBuy={() => void buy(product)}
              />
            ))}
          </ul>
          <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">
            {planLocked ? t('credits.store.renewLocked') : t('credits.store.planNote')}
          </p>
        </section>
      )}
      {packs.length > 0 && (
        <section className="flex flex-col gap-3" data-testid="credits-packs">
          <h2 className="ws-section-title">{t('credits.store.packsTitle')}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {packs.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                highlighted={false}
                action={t('credits.store.buy')}
                disabled={!!busy}
                busy={busy === product.id}
                onBuy={() => void buy(product)}
              />
            ))}
          </ul>
          <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">
            {t('credits.store.packNote')}
          </p>
        </section>
      )}
      {error && (
        <p
          role="alert"
          data-testid="credits-buy-error"
          className="text-[13px] text-red-600 dark:text-red-400"
        >
          {error}
        </p>
      )}
      <p className="flex items-center gap-1.5 text-[12.5px] text-[color:var(--ws-ink-mute)]">
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
        {t('credits.store.payNote')}
      </p>
    </>
  );
}

// ---- Coming back from Pesepay -------------------------------------------------------

const POLL_MS = 3_000;
const POLL_FOR_MS = 2 * 60 * 1000;

function paymentIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const id = new URLSearchParams(window.location.search).get('payment');
  return id && /^pay_[a-z0-9]{8,64}$/i.test(id) ? id : null;
}

function forgetPaymentInUrl(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('payment');
  window.history.replaceState(window.history.state, '', url.toString());
}

/**
 * After Pesepay sends the student back (`?payment=`), show how the payment
 * ended: checked with Pesepay every few seconds for two minutes while it is
 * open. The reconciler keeps checking after that, so a late confirmation still
 * adds the credits.
 */
export function PaymentResult({ onSettled }: { onSettled: () => void }) {
  const { t, locale } = useI18n();
  const [paymentId] = useState(paymentIdFromUrl);
  const [payment, setPayment] = useState<PaymentSummary | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const [hidden, setHidden] = useState(false);
  const settledRef = useRef(false);

  const check = useCallback(async () => {
    if (!paymentId) return null;
    const next = await fetchPayment(paymentId);
    if (next) setPayment(next);
    return next;
  }, [paymentId]);

  useEffect(() => {
    if (!paymentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const loop = async () => {
      const next = await check();
      if (cancelled) return;
      const open = !next || next.status === 'pending' || next.status === 'created';
      if (!open) {
        if (!settledRef.current) {
          settledRef.current = true;
          if (next?.status === 'paid') announceCreditsChanged();
          onSettled();
        }
        return;
      }
      if (Date.now() - started > POLL_FOR_MS) {
        setGaveUp(true);
        return;
      }
      timer = setTimeout(() => void loop(), POLL_MS);
    };
    void loop();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [paymentId, check, onSettled]);

  if (!paymentId || hidden) return null;

  const dismiss = () => {
    forgetPaymentInUrl();
    setHidden(true);
  };

  let icon = <Loader2 className="size-4 shrink-0 animate-spin text-[#0ea28e]" aria-hidden="true" />;
  let tone = 'border-[color:var(--ws-line)] bg-[var(--ws-surface)]';
  let message = t('credits.payment.checking');
  if (payment?.status === 'paid') {
    icon = <CheckCircle2 className="size-4 shrink-0 text-[#0ea28e]" aria-hidden="true" />;
    tone = 'border-[#12b8a1]/60 bg-[#12b8a1]/10';
    message =
      payment.kind === 'plan' && payment.periodEndsAt
        ? t('credits.payment.paidPlan', {
            name: payment.productName,
            date: formatDay(payment.periodEndsAt, locale),
          })
        : t('credits.payment.paid', { count: payment.credits });
  } else if (payment?.status === 'failed' || payment?.status === 'expired') {
    icon = <XCircle className="size-4 shrink-0 text-[#ee4623]" aria-hidden="true" />;
    tone = 'border-[#ee4623]/40 bg-[#ee4623]/5';
    message = t('credits.payment.failed');
  } else if (gaveUp) {
    icon = <Clock className="size-4 shrink-0 text-[#c9a30f]" aria-hidden="true" />;
    tone = 'border-[#f5d65b]/70 bg-[#f5d65b]/10';
    message = t('credits.payment.stillPending');
  }

  return (
    <section
      role="status"
      data-testid="credits-payment-result"
      data-status={payment?.status ?? 'checking'}
      className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 text-[13px]', tone)}
    >
      <span className="mt-0.5">{icon}</span>
      <p className="min-w-0 flex-1 text-[color:var(--ws-ink)]">{message}</p>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t('credits.payment.dismiss')}
        className="shrink-0 rounded p-0.5 text-[color:var(--ws-ink-mute)] hover:text-[color:var(--ws-ink)]"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </section>
  );
}

// ---- Payments list ----------------------------------------------------------------

function statusLabel(status: PaymentSummary['status'], t: Translate): string {
  switch (status) {
    case 'paid':
      return t('credits.payment.status.paid');
    case 'failed':
      return t('credits.payment.status.failed');
    case 'expired':
      return t('credits.payment.status.expired');
    default:
      return t('credits.payment.status.pending');
  }
}

export function PaymentsList({ payments }: { payments: PaymentSummary[] }) {
  const { t, locale } = useI18n();
  if (!payments.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="ws-section-title">{t('credits.payment.title')}</h2>
      <ul
        data-testid="credits-payments"
        className="divide-y divide-[color:var(--ws-line)] rounded-xl border border-[color:var(--ws-line)] bg-[var(--ws-surface)]"
      >
        {payments.map((payment) => (
          <li key={payment.id} className="flex items-center gap-3 px-4 py-3 text-[13px]">
            <span className="min-w-0 flex-1 truncate text-[color:var(--ws-ink)]">
              {payment.productName}
            </span>
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
                payment.status === 'paid'
                  ? 'bg-[#12b8a1]/15 text-[#0ea28e]'
                  : payment.status === 'failed' || payment.status === 'expired'
                    ? 'bg-[#ee4623]/10 text-[#ee4623]'
                    : 'bg-[var(--ws-accent-wash)] text-[color:var(--ws-ink-mute)]',
              )}
            >
              {statusLabel(payment.status, t)}
            </span>
            <span className="shrink-0 text-[12px] text-[color:var(--ws-ink-mute)]">
              {formatDay(payment.createdAt, locale)}
            </span>
            <span className="w-16 shrink-0 text-right font-medium tabular-nums text-[color:var(--ws-ink)]">
              {formatPrice(payment.priceCents, payment.currency, locale)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
