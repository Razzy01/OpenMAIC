/**
 * Payments against Pesepay: opening a checkout, and reading a payment's status
 * back from Pesepay to settle it (./payments.ts grants the credits). A status
 * is only ever taken from Pesepay's own status endpoint: the callback and the
 * student's return to the app are hints to go and check, never proof.
 */
import { createLogger } from '@/lib/logger';
import {
  checkPesepayPayment,
  initiatePesepayPayment,
  pesepayConfig,
  pesepayOutcome,
  type PesepayConfig,
} from '@/lib/server/payments/pesepay';

import {
  applyPaymentStatusIn,
  createPaymentIn,
  expireStalePayments,
  listPaymentsToCheck,
  markPaymentNotStarted,
  markPaymentStarted,
  readPayment,
  type CheckoutRefusal,
  type CreditPayment,
} from './payments';
import type { CreditDatabase } from './store';

const log = createLogger('Payments');

export const PESEPAY = 'pesepay';

/** A student's return to the app checks Pesepay at most this often per payment. */
const MIN_CHECK_GAP_MS = 5_000;

export interface CheckoutUrls {
  /** Where Pesepay sends its result callback. */
  resultUrl: string;
  /** Where the student comes back to, given the payment's id. */
  returnUrl(paymentId: string): string;
}

export type CheckoutAnswer =
  | { ok: true; paymentId: string; redirectUrl: string }
  | { ok: false; reason: CheckoutRefusal | 'not-configured' | 'provider-failed' };

/** Record the checkout and ask Pesepay for its checkout page. */
export async function startCheckout(
  db: CreditDatabase,
  ownerId: string,
  productId: string,
  urls: CheckoutUrls,
  config: PesepayConfig | undefined = pesepayConfig(),
): Promise<CheckoutAnswer> {
  if (!config) return { ok: false, reason: 'not-configured' };
  const created = await db.transaction((tx) => createPaymentIn(tx, ownerId, productId, PESEPAY));
  if (!created.ok) return created;
  const payment = created.payment;
  try {
    const started = await initiatePesepayPayment(config, {
      amount: { amount: payment.priceCents / 100, currencyCode: payment.currency },
      reasonForPayment: `Studyzi: ${payment.productName}`,
      merchantReference: payment.id,
      resultUrl: urls.resultUrl,
      returnUrl: urls.returnUrl(payment.id),
    });
    await markPaymentStarted(db.pool, payment.id, {
      providerRef: started.referenceNumber,
      redirectUrl: started.redirectUrl,
      pollUrl: started.pollUrl,
    });
    return { ok: true, paymentId: payment.id, redirectUrl: started.redirectUrl };
  } catch (error) {
    log.warn(`Pesepay would not open a checkout for ${payment.id}:`, error);
    await markPaymentNotStarted(db.pool, payment.id, (error as Error).message);
    return { ok: false, reason: 'provider-failed' };
  }
}

/**
 * Read the payment's status from Pesepay and settle it. Answers the payment as
 * it now stands; when Pesepay cannot be reached it is left as it was, to be
 * checked again.
 */
export async function refreshPayment(
  db: CreditDatabase,
  payment: CreditPayment,
  options: { force?: boolean; config?: PesepayConfig } = {},
): Promise<CreditPayment> {
  const config = options.config ?? pesepayConfig();
  const open = payment.status === 'pending' || payment.status === 'expired';
  if (!config || !open || !payment.providerRef || payment.provider !== PESEPAY) return payment;
  if (
    !options.force &&
    payment.lastCheckedAt &&
    Date.now() - Date.parse(payment.lastCheckedAt) < MIN_CHECK_GAP_MS
  ) {
    return payment;
  }
  try {
    const status = await checkPesepayPayment(config, payment.providerRef);
    const settled = await db.transaction((tx) =>
      applyPaymentStatusIn(tx, payment.id, {
        outcome: pesepayOutcome(status.transactionStatus),
        providerStatus: status.transactionStatus || 'UNKNOWN',
        description: status.transactionStatusDescription,
        amount: status.amountDetails,
      }),
    );
    if (settled?.changed) {
      log.info(`Payment ${payment.id} is ${settled.payment.status} (${status.transactionStatus})`);
    }
    return settled?.payment ?? payment;
  } catch (error) {
    log.warn(`Could not check payment ${payment.id} with Pesepay:`, error);
    await db.pool
      .query(
        `UPDATE credit_payments SET checks = checks + 1, last_checked_at = now()
         WHERE id = $1`,
        [payment.id],
      )
      .catch(() => undefined);
    return (await readPayment(db.pool, payment.id)) ?? payment;
  }
}

/**
 * One reconciler pass: give up on stale payments, then check the open ones
 * that are due. Pesepay sends its callback once and never again, so this is
 * what makes sure a paid student always gets their credits.
 */
export async function syncOpenPayments(db: CreditDatabase): Promise<number> {
  if (!pesepayConfig()) return 0;
  await expireStalePayments(db.pool);
  let settled = 0;
  for (const payment of await listPaymentsToCheck(db.pool)) {
    const after = await refreshPayment(db, payment, { force: true });
    if (after.status !== payment.status) settled += 1;
  }
  return settled;
}
