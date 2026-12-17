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

export type CreditsState =
  | { enabled: false }
  | {
      enabled: true;
      /** The signed-in account may open the admin page. */
      admin: boolean;
      balance: CreditBalance;
      prices: Record<CreditAction, number>;
      history: CreditHistoryEntry[];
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
  };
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
