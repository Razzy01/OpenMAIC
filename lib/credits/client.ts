/**
 * The browser's side of Studyzi credits (`/api/credits`): what the account
 * holds, and one event every part of the app fires after something may have
 * changed the balance (a start, a refusal, a redeemed code), so every display
 * of it refreshes.
 */

export const CREDITS_CHANGED_EVENT = 'studyzi:credits-changed';

/** The `errorCode` of a start refused for lack of credits (HTTP 402). */
export const INSUFFICIENT_CREDITS = 'INSUFFICIENT_CREDITS';

export type CreditAction = 'classroom' | 'visualise-video' | 'visualise-lesson';

export interface CreditBalance {
  total: number;
  plan: number;
  topup: number;
  nextExpiry: string | null;
  held: number;
}

export interface CreditHistoryEntry {
  id: string;
  entry: 'grant' | 'hold' | 'release' | 'adjust';
  delta: number;
  action: string | null;
  source: 'starter' | 'bonus' | 'purchase' | 'plan' | 'admin' | null;
  code: string | null;
  note: string | null;
  at: string;
  /** A use whose work is still going: it may still be refunded. */
  pending: boolean;
  /** The classroom a use was for, when it is known. */
  subject: string | null;
}

/** A monthly plan or top-up pack on sale. Prices are in cents. */
export interface StoreProduct {
  id: string;
  kind: 'plan' | 'pack';
  name: string;
  description: string | null;
  credits: number;
  priceCents: number;
  currency: string;
  periodDays: number | null;
}

export interface PlanStatus {
  current: {
    productId: string;
    name: string;
    credits: number;
    startsAt: string;
    endsAt: string;
    renewable: boolean;
    daysLeft: number;
  } | null;
  ended: { productId: string; name: string; endedAt: string; recent: boolean } | null;
}

export type PaymentStatusName = 'created' | 'pending' | 'paid' | 'failed' | 'expired';

export interface PaymentSummary {
  id: string;
  kind: 'plan' | 'pack';
  productName: string;
  credits: number;
  priceCents: number;
  currency: string;
  status: PaymentStatusName;
  createdAt: string;
  periodEndsAt?: string | null;
}

export type CreditsState =
  | { enabled: false }
  | {
      enabled: true;
      /** The signed-in account may open the admin page. */
      admin: boolean;
      balance: CreditBalance;
      prices: Record<CreditAction, number>;
      history: CreditHistoryEntry[];
      /** Plans and packs on sale; empty while buying is not available. */
      store: StoreProduct[];
      plan: PlanStatus;
      payments: PaymentSummary[];
    };

export function announceCreditsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CREDITS_CHANGED_EVENT));
}

/** Whether a response refused the work for lack of credits; announces it if so. */
export function isCreditsRefusal(response: Response): boolean {
  if (response.status !== 402) return false;
  announceCreditsChanged();
  return true;
}

export async function fetchCredits(): Promise<CreditsState | null> {
  const response = await fetch('/api/credits', { cache: 'no-store' });
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as
    | ({ success: true } & CreditsState)
    | null;
  if (!body) return null;
  if (!body.enabled) return { enabled: false };
  return {
    enabled: true,
    admin: body.admin === true,
    balance: body.balance,
    prices: body.prices,
    history: body.history,
    store: body.store ?? [],
    plan: body.plan ?? { current: null, ended: null },
    payments: body.payments ?? [],
  };
}

/** A price in cents, as money: "$4.99". */
export function formatPrice(cents: number, currency: string, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

export type CheckoutRefusal =
  | 'unknown-product'
  | 'plan-active'
  | 'too-many'
  | 'not-configured'
  | 'provider-failed'
  | 'failed';

/** Start buying a product. On success the browser should go to `redirectUrl` (Pesepay). */
export async function startCheckout(
  productId: string,
): Promise<{ ok: true; redirectUrl: string } | { ok: false; reason: CheckoutRefusal }> {
  try {
    const response = await fetch('/api/credits/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId }),
    });
    const body = (await response.json().catch(() => null)) as {
      success?: boolean;
      redirectUrl?: string;
      reason?: string;
    } | null;
    if (response.ok && body?.success && typeof body.redirectUrl === 'string') {
      return { ok: true, redirectUrl: body.redirectUrl };
    }
    const reason = body?.reason;
    if (
      reason === 'unknown-product' ||
      reason === 'plan-active' ||
      reason === 'too-many' ||
      reason === 'not-configured' ||
      reason === 'provider-failed'
    ) {
      return { ok: false, reason };
    }
    return { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** One of the student's payments, checked with Pesepay while it is open. */
export async function fetchPayment(paymentId: string): Promise<PaymentSummary | null> {
  try {
    const response = await fetch(`/api/credits/payments/${encodeURIComponent(paymentId)}`, {
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as {
      payment?: PaymentSummary;
    } | null;
    return body?.payment ?? null;
  } catch {
    return null;
  }
}

export type RedeemAnswer =
  | { ok: true; credits: number }
  | {
      ok: false;
      reason: 'unknown' | 'expired' | 'used-up' | 'already-redeemed' | 'rate-limited' | 'failed';
    };

export async function redeemCreditCode(code: string): Promise<RedeemAnswer> {
  try {
    const response = await fetch('/api/credits/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const body = (await response.json().catch(() => null)) as {
      success?: boolean;
      credits?: number;
      reason?: string;
    } | null;
    if (response.ok && body?.success && typeof body.credits === 'number') {
      announceCreditsChanged();
      return { ok: true, credits: body.credits };
    }
    if (response.status === 429) return { ok: false, reason: 'rate-limited' };
    const reason = body?.reason;
    if (
      reason === 'unknown' ||
      reason === 'expired' ||
      reason === 'used-up' ||
      reason === 'already-redeemed'
    ) {
      return { ok: false, reason };
    }
    return { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
