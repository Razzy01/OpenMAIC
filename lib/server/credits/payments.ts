/**
 * Buying credits: the products an admin sells (monthly plans and top-up
 * packs), the payments students make for them, and turning a confirmed payment
 * into credits exactly once. The payment provider is called by the routes and
 * the reconciler (./payment-sync.ts); everything here is SQL.
 *
 * A monthly plan is a prepaid period (mobile money cannot be debited
 * automatically): paying for it grants the plan's credits in the `plan` pocket,
 * spent first and gone at the period's end. A plan can be bought when the
 * student has none, or renewed in the last days of the current one; the
 * renewal's period starts when the current one ends, and its credits can be
 * used at once. A pack grants top-up credits that last as long as the top-up
 * setting says.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '@openmaic/storage/document/pg';

import { grantCreditsIn, lockOwnerCreditsIn, readSettings, topupExpiry } from './ledger';

export type ProductKind = 'plan' | 'pack';

/** How many days before a plan ends it can be renewed. */
export const RENEW_WINDOW_DAYS = 7;
/** A payment never finished after this long is given up on. */
export const PAYMENT_GIVE_UP_MS = 48 * 60 * 60 * 1000;
/** A payment whose checkout never opened is given up on after this long. */
export const PAYMENT_UNSTARTED_MS = 30 * 60 * 1000;
/** Most payments a student may start in the window, so checkout cannot be flooded. */
export const MAX_RECENT_PAYMENTS = 6;
export const RECENT_PAYMENTS_WINDOW_MS = 15 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CreditProduct {
  id: string;
  kind: ProductKind;
  name: string;
  description: string | null;
  credits: number;
  priceCents: number;
  currency: string;
  /** Plans only: how long one period lasts. */
  periodDays: number | null;
  active: boolean;
  sort: number;
}

export type PaymentStatusName = 'created' | 'pending' | 'paid' | 'failed' | 'expired';

export interface CreditPayment {
  id: string;
  ownerId: string;
  productId: string;
  kind: ProductKind;
  productName: string;
  credits: number;
  priceCents: number;
  currency: string;
  status: PaymentStatusName;
  provider: string;
  providerRef: string | null;
  redirectUrl: string | null;
  providerStatus: string | null;
  failure: string | null;
  periodStartsAt: string | null;
  periodEndsAt: string | null;
  checks: number;
  lastCheckedAt: string | null;
  createdAt: string;
  settledAt: string | null;
  /** The student's email, when the listing joined it in. */
  ownerEmail?: string | null;
}

function int(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

// ---- Products -------------------------------------------------------------------

type ProductRow = {
  id: string;
  kind: ProductKind;
  name: string;
  description: string | null;
  credits: number | string;
  price_cents: number | string;
  currency: string;
  period_days: number | string | null;
  active: boolean;
  sort: number | string;
};

function productOf(row: ProductRow): CreditProduct {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    description: row.description,
    credits: int(row.credits),
    priceCents: int(row.price_cents),
    currency: row.currency,
    periodDays: row.period_days === null ? null : int(row.period_days),
    active: row.active,
    sort: int(row.sort),
  };
}

const PRODUCT_COLUMNS =
  'id, kind, name, description, credits, price_cents, currency, period_days, active, sort';

export async function listProducts(
  queryable: Queryable,
  options: { activeOnly?: boolean } = {},
): Promise<CreditProduct[]> {
  const { rows } = await queryable.query<ProductRow>(
    `SELECT ${PRODUCT_COLUMNS} FROM credit_products
     ${options.activeOnly ? 'WHERE active' : ''}
     ORDER BY kind DESC, sort ASC, price_cents ASC, created_at ASC`,
  );
  return rows.map(productOf);
}

export async function readProduct(queryable: Queryable, id: string): Promise<CreditProduct | null> {
  const { rows } = await queryable.query<ProductRow>(
    `SELECT ${PRODUCT_COLUMNS} FROM credit_products WHERE id = $1`,
    [id],
  );
  return rows[0] ? productOf(rows[0]) : null;
}

export interface ProductInput {
  kind?: unknown;
  name?: unknown;
  description?: unknown;
  credits?: unknown;
  priceCents?: unknown;
  periodDays?: unknown;
  active?: unknown;
  sort?: unknown;
}

export type ProductRefusal =
  | 'invalid-kind'
  | 'invalid-name'
  | 'invalid-credits'
  | 'invalid-price'
  | 'invalid-period'
  | 'unknown-product';

function wholeIn(value: unknown, min: number, max: number): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

/**
 * Create a product (no `id`) or change one. Every field is checked; on a
 * change, the kind stays what it was. Payments keep their own copy of what was
 * bought, so changing a product never changes a past payment.
 */
export async function saveProduct(
  queryable: Queryable,
  id: string | null,
  input: ProductInput,
  actor: string,
): Promise<{ ok: true; product: CreditProduct } | { ok: false; reason: ProductRefusal }> {
  const existing = id ? await readProduct(queryable, id) : null;
  if (id && !existing) return { ok: false, reason: 'unknown-product' };
  const kind = existing?.kind ?? input.kind;
  if (kind !== 'plan' && kind !== 'pack') return { ok: false, reason: 'invalid-kind' };
  const name = typeof input.name === 'string' ? input.name.trim() : existing?.name;
  if (!name || name.length > 60) return { ok: false, reason: 'invalid-name' };
  const description =
    input.description === undefined
      ? (existing?.description ?? null)
      : typeof input.description === 'string' && input.description.trim()
        ? input.description.trim().slice(0, 200)
        : null;
  const credits =
    input.credits === undefined ? existing?.credits : wholeIn(input.credits, 1, 100_000);
  if (!credits) return { ok: false, reason: 'invalid-credits' };
  const priceCents =
    input.priceCents === undefined
      ? existing?.priceCents
      : wholeIn(input.priceCents, 1, 10_000_000);
  if (!priceCents) return { ok: false, reason: 'invalid-price' };
  let periodDays: number | null = null;
  if (kind === 'plan') {
    periodDays =
      input.periodDays === undefined
        ? (existing?.periodDays ?? 30)
        : wholeIn(input.periodDays, 1, 366);
    if (!periodDays) return { ok: false, reason: 'invalid-period' };
  }
  const active = typeof input.active === 'boolean' ? input.active : (existing?.active ?? true);
  const sort =
    input.sort === undefined ? (existing?.sort ?? 0) : (wholeIn(input.sort, -1000, 1000) ?? 0);
  const productId = existing?.id ?? `product_${randomUUID()}`;
  const { rows } = await queryable.query<ProductRow>(
    `INSERT INTO credit_products
       (id, kind, name, description, credits, price_cents, currency, period_days, active, sort,
        updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'USD', $7, $8, $9, $10)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, description = EXCLUDED.description, credits = EXCLUDED.credits,
       price_cents = EXCLUDED.price_cents, period_days = EXCLUDED.period_days,
       active = EXCLUDED.active, sort = EXCLUDED.sort, updated_by = EXCLUDED.updated_by,
       updated_at = now()
     RETURNING ${PRODUCT_COLUMNS}`,
    [productId, kind, name, description, credits, priceCents, periodDays, active, sort, actor],
  );
  return { ok: true, product: productOf(rows[0]!) };
}

// ---- The student's plan ---------------------------------------------------------

export interface PlanStatus {
  /** The plan paid for furthest into the future, while it lasts. */
  current: {
    productId: string;
    name: string;
    credits: number;
    startsAt: string;
    endsAt: string;
    /** Whether it can be renewed now (its last days). */
    renewable: boolean;
    /** Whole days until it ends, rounded up. */
    daysLeft: number;
  } | null;
  /** The most recent plan that has ended, when there is no current one. */
  ended: {
    productId: string;
    name: string;
    endedAt: string;
    /** Ended in the last two weeks: worth a reminder. */
    recent: boolean;
  } | null;
}

/** How long after a plan ends the student is reminded to renew it. */
export const ENDED_REMINDER_DAYS = 14;

export async function readPlanStatus(
  queryable: Queryable,
  ownerId: string,
  now: Date = new Date(),
): Promise<PlanStatus> {
  const { rows } = await queryable.query<{
    product_id: string;
    product_name: string;
    credits: number | string;
    period_starts_at: Date | string;
    period_ends_at: Date | string;
  }>(
    `SELECT product_id, product_name, credits, period_starts_at, period_ends_at
     FROM credit_payments
     WHERE owner_id = $1 AND status = 'paid' AND kind = 'plan' AND period_ends_at IS NOT NULL
     ORDER BY period_ends_at DESC LIMIT 1`,
    [ownerId],
  );
  const latest = rows[0];
  if (!latest) return { current: null, ended: null };
  const endsAt = new Date(latest.period_ends_at);
  if (endsAt.getTime() <= now.getTime()) {
    return {
      current: null,
      ended: {
        productId: latest.product_id,
        name: latest.product_name,
        endedAt: endsAt.toISOString(),
        recent: now.getTime() - endsAt.getTime() < ENDED_REMINDER_DAYS * DAY_MS,
      },
    };
  }
  return {
    current: {
      productId: latest.product_id,
      name: latest.product_name,
      credits: int(latest.credits),
      startsAt: new Date(latest.period_starts_at).toISOString(),
      endsAt: endsAt.toISOString(),
      renewable: endsAt.getTime() - now.getTime() <= RENEW_WINDOW_DAYS * DAY_MS,
      daysLeft: Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS),
    },
    ended: null,
  };
}

// ---- Payments -------------------------------------------------------------------

type PaymentRow = {
  id: string;
  owner_id: string;
  product_id: string;
  kind: ProductKind;
  product_name: string;
  credits: number | string;
  price_cents: number | string;
  currency: string;
  period_days: number | string | null;
  status: PaymentStatusName;
  provider: string;
  provider_ref: string | null;
  redirect_url: string | null;
  provider_status: string | null;
  failure: string | null;
  period_starts_at: Date | string | null;
  period_ends_at: Date | string | null;
  checks: number | string;
  last_checked_at: Date | string | null;
  created_at: Date | string;
  settled_at: Date | string | null;
  owner_email?: string | null;
};

function paymentOf(row: PaymentRow): CreditPayment {
  return {
    id: row.id,
    ownerId: row.owner_id,
    productId: row.product_id,
    kind: row.kind,
    productName: row.product_name,
    credits: int(row.credits),
    priceCents: int(row.price_cents),
    currency: row.currency,
    status: row.status,
    provider: row.provider,
    providerRef: row.provider_ref,
    redirectUrl: row.redirect_url,
    providerStatus: row.provider_status,
    failure: row.failure,
    periodStartsAt: iso(row.period_starts_at),
    periodEndsAt: iso(row.period_ends_at),
    checks: int(row.checks),
    lastCheckedAt: iso(row.last_checked_at),
    createdAt: iso(row.created_at)!,
    settledAt: iso(row.settled_at),
    ...(row.owner_email !== undefined ? { ownerEmail: row.owner_email } : {}),
  };
}

export async function readPayment(
  queryable: Queryable,
  id: string,
  ownerId?: string,
): Promise<CreditPayment | null> {
  const { rows } = await queryable.query<PaymentRow>(
    `SELECT * FROM credit_payments WHERE id = $1 ${ownerId ? 'AND owner_id = $2' : ''}`,
    ownerId ? [id, ownerId] : [id],
  );
  return rows[0] ? paymentOf(rows[0]) : null;
}

export async function listPayments(
  queryable: Queryable,
  ownerId: string | null,
  limit = 20,
): Promise<CreditPayment[]> {
  const { rows } = await queryable.query<PaymentRow>(
    `SELECT p.*, a.email AS owner_email
     FROM credit_payments p LEFT JOIN credit_accounts a ON a.owner_id = p.owner_id
     ${ownerId ? 'WHERE p.owner_id = $2' : ''}
     ORDER BY p.created_at DESC LIMIT $1`,
    ownerId ? [Math.max(1, Math.min(200, limit)), ownerId] : [Math.max(1, Math.min(200, limit))],
  );
  return rows.map(paymentOf);
}

export type CheckoutRefusal = 'unknown-product' | 'plan-active' | 'too-many';

/**
 * Record a checkout the student is about to make, under the owner's credit
 * lock: refuses a product no longer sold, a plan while the current one has
 * more than the renewal window left, and too many checkouts in a short time.
 */
export async function createPaymentIn(
  tx: Queryable,
  ownerId: string,
  productId: string,
  provider: string,
  now: Date = new Date(),
): Promise<{ ok: true; payment: CreditPayment } | { ok: false; reason: CheckoutRefusal }> {
  await lockOwnerCreditsIn(tx, ownerId);
  const product = await readProduct(tx, productId);
  if (!product || !product.active) return { ok: false, reason: 'unknown-product' };
  if (product.kind === 'plan') {
    const plan = await readPlanStatus(tx, ownerId, now);
    if (plan.current && !plan.current.renewable) return { ok: false, reason: 'plan-active' };
  }
  const recent = await tx.query<{ n: string | number }>(
    `SELECT count(*) AS n FROM credit_payments
     WHERE owner_id = $1 AND created_at > $2`,
    [ownerId, new Date(now.getTime() - RECENT_PAYMENTS_WINDOW_MS)],
  );
  if (int(recent.rows[0]?.n) >= MAX_RECENT_PAYMENTS) return { ok: false, reason: 'too-many' };
  const { rows } = await tx.query<PaymentRow>(
    `INSERT INTO credit_payments
       (id, owner_id, product_id, kind, product_name, credits, price_cents, currency,
        period_days, provider)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      `pay_${randomUUID().replace(/-/g, '')}`,
      ownerId,
      product.id,
      product.kind,
      product.name,
      product.credits,
      product.priceCents,
      product.currency,
      product.periodDays,
      provider,
    ],
  );
  return { ok: true, payment: paymentOf(rows[0]!) };
}

/** The provider opened a checkout for the payment. */
export async function markPaymentStarted(
  queryable: Queryable,
  id: string,
  started: { providerRef: string; redirectUrl: string; pollUrl: string | null },
): Promise<void> {
  await queryable.query(
    `UPDATE credit_payments
     SET status = 'pending', provider_ref = $2, redirect_url = $3, poll_url = $4,
         updated_at = now()
     WHERE id = $1 AND status = 'created'`,
    [id, started.providerRef, started.redirectUrl, started.pollUrl],
  );
}

/** The provider would not open a checkout: nothing was paid. */
export async function markPaymentNotStarted(
  queryable: Queryable,
  id: string,
  failure: string,
): Promise<void> {
  await queryable.query(
    `UPDATE credit_payments
     SET status = 'failed', failure = $2, updated_at = now(), settled_at = now()
     WHERE id = $1 AND status = 'created'`,
    [id, failure.slice(0, 300)],
  );
}

/** A status read from the provider: never from a callback or the browser. */
export interface ConfirmedStatus {
  outcome: 'paid' | 'failed' | 'pending';
  providerStatus: string;
  description: string | null;
  /** What the provider says was paid, to compare with the price. */
  amount: { amount: number; currencyCode: string } | null;
}

export type PaymentSettlement =
  | { changed: false; payment: CreditPayment }
  | { changed: true; payment: CreditPayment };

/**
 * Apply a status read back from the provider. Grants the credits when the
 * payment is confirmed paid for the right amount, once: the payment row is
 * locked, a settled payment is never changed again, and the grant's reference
 * `payment:<id>` cannot be granted twice. A paid amount below the price, or in
 * another currency, grants nothing and marks the payment failed for an admin.
 */
export async function applyPaymentStatusIn(
  tx: Queryable,
  id: string,
  status: ConfirmedStatus,
  now: Date = new Date(),
): Promise<PaymentSettlement | null> {
  const found = await tx.query<{ owner_id: string }>(
    'SELECT owner_id FROM credit_payments WHERE id = $1',
    [id],
  );
  const ownerId = found.rows[0]?.owner_id;
  if (!ownerId) return null;
  await lockOwnerCreditsIn(tx, ownerId);
  const locked = await tx.query<PaymentRow>(
    'SELECT * FROM credit_payments WHERE id = $1 FOR UPDATE',
    [id],
  );
  const row = locked.rows[0]!;
  const payment = paymentOf(row);
  const unsettled = payment.status === 'pending' || payment.status === 'expired';
  if (!unsettled) return { changed: false, payment };

  if (status.outcome === 'pending') {
    await tx.query(
      `UPDATE credit_payments SET provider_status = $2, checks = checks + 1,
         last_checked_at = $3, updated_at = $3 WHERE id = $1`,
      [id, status.providerStatus, now],
    );
    return { changed: false, payment: (await readPayment(tx, id))! };
  }

  if (status.outcome === 'failed') {
    await tx.query(
      `UPDATE credit_payments SET status = 'failed', provider_status = $2, failure = $3,
         checks = checks + 1, last_checked_at = $4, updated_at = $4, settled_at = $4
       WHERE id = $1`,
      [id, status.providerStatus, status.description?.slice(0, 300) ?? null, now],
    );
    return { changed: true, payment: (await readPayment(tx, id))! };
  }

  const paidCents = status.amount ? Math.round(status.amount.amount * 100) : null;
  const rightAmount =
    paidCents !== null &&
    paidCents >= payment.priceCents &&
    status.amount!.currencyCode.toUpperCase() === payment.currency.toUpperCase();
  if (!rightAmount) {
    await tx.query(
      `UPDATE credit_payments SET status = 'failed', provider_status = $2, failure = $3,
         checks = checks + 1, last_checked_at = $4, updated_at = $4, settled_at = $4
       WHERE id = $1`,
      [
        id,
        status.providerStatus,
        `Paid amount ${status.amount ? `${status.amount.amount} ${status.amount.currencyCode}` : 'unknown'} does not match the price; no credits were added`,
        now,
      ],
    );
    return { changed: true, payment: (await readPayment(tx, id))! };
  }

  let startsAt: Date | null = null;
  let endsAt: Date | null = null;
  let expiresAt: Date;
  if (payment.kind === 'plan') {
    const plan = await readPlanStatus(tx, ownerId, now);
    startsAt = plan.current ? new Date(plan.current.endsAt) : now;
    endsAt = new Date(startsAt.getTime() + int(row.period_days ?? 30) * DAY_MS);
    expiresAt = endsAt;
  } else {
    expiresAt = topupExpiry((await readSettings(tx)).topupValidDays, now);
  }
  const grantId = await grantCreditsIn(tx, {
    ownerId,
    pocket: payment.kind === 'plan' ? 'plan' : 'topup',
    source: payment.kind === 'plan' ? 'plan' : 'purchase',
    sourceRef: `payment:${id}`,
    amount: payment.credits,
    expiresAt,
    note: payment.productName,
    actor: `payment:${payment.provider}`,
  });
  await tx.query(
    `UPDATE credit_payments SET status = 'paid', provider_status = $2, grant_id = $3,
       period_starts_at = $4, period_ends_at = $5, failure = NULL,
       checks = checks + 1, last_checked_at = $6, updated_at = $6, settled_at = $6
     WHERE id = $1`,
    [id, status.providerStatus, grantId, startsAt, endsAt, now],
  );
  return { changed: true, payment: (await readPayment(tx, id))! };
}

/**
 * Payments whose status should be read again now: unsettled, with a checkout,
 * and not checked recently. Checks back off from one minute to half an hour
 * the more often a payment was checked.
 */
export async function listPaymentsToCheck(
  queryable: Queryable,
  now: Date = new Date(),
  limit = 25,
): Promise<CreditPayment[]> {
  const { rows } = await queryable.query<PaymentRow>(
    `SELECT * FROM credit_payments
     WHERE status = 'pending' AND provider_ref IS NOT NULL
       AND (last_checked_at IS NULL
            OR last_checked_at < $1::timestamptz - LEAST(interval '30 minutes',
                                            interval '1 minute' * power(2, LEAST(checks, 5))))
     ORDER BY last_checked_at ASC NULLS FIRST
     LIMIT $2`,
    [now, limit],
  );
  return rows.map(paymentOf);
}

/**
 * Give up on payments that never finished: a checkout never opened after half
 * an hour, or still unpaid after two days. Expired payments are still settled
 * if the provider later confirms them (a late callback).
 */
export async function expireStalePayments(
  queryable: Queryable,
  now: Date = new Date(),
): Promise<number> {
  const { rows } = await queryable.query<{ id: string }>(
    `UPDATE credit_payments SET status = 'expired', updated_at = $1, settled_at = $1
     WHERE (status = 'created' AND created_at < $2)
        OR (status = 'pending' AND created_at < $3)
     RETURNING id`,
    [
      now,
      new Date(now.getTime() - PAYMENT_UNSTARTED_MS),
      new Date(now.getTime() - PAYMENT_GIVE_UP_MS),
    ],
  );
  return rows.length;
}

/** Find a payment by the provider's reference (a callback names it this way). */
export async function findPaymentByProviderRef(
  queryable: Queryable,
  provider: string,
  providerRef: string,
): Promise<CreditPayment | null> {
  const { rows } = await queryable.query<PaymentRow>(
    'SELECT * FROM credit_payments WHERE provider = $1 AND provider_ref = $2',
    [provider, providerRef],
  );
  return rows[0] ? paymentOf(rows[0]) : null;
}
