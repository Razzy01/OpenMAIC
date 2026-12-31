/**
 * POST /api/credits/checkout `{ productId }`: start buying a monthly plan or a
 * top-up pack. Answers Pesepay's checkout address for the browser to open;
 * the credits are added only once Pesepay confirms the payment.
 */
import type { NextRequest } from 'next/server';

import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { checkoutUrls } from '@/lib/server/credits/checkout-urls';
import { openAccountIn, readSettings } from '@/lib/server/credits/ledger';
import { startCheckout } from '@/lib/server/credits/payment-sync';
import { creditDatabase, isCreditsEnabled } from '@/lib/server/credits/store';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REFUSALS = {
  'unknown-product': [404, 'That plan or pack is no longer offered.'],
  'plan-active': [409, 'Your plan can be renewed in its last 7 days.'],
  'too-many': [429, 'Too many payments started. Wait a few minutes and try again.'],
  'not-configured': [503, 'Buying credits is not available yet.'],
  'provider-failed': [502, 'Pesepay could not start the payment. Please try again.'],
} as const;

export async function POST(req: NextRequest) {
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    if (!isCreditsEnabled()) {
      return ownerApiError('INVALID_REQUEST', 409, 'Credits are not switched on', headers);
    }
    const body = (await req.json().catch(() => null)) as { productId?: unknown } | null;
    const productId = typeof body?.productId === 'string' ? body.productId.slice(0, 80) : '';
    if (!productId) {
      return ownerApiError('MISSING_REQUIRED_FIELD', 400, 'productId is required', headers);
    }
    const db = await creditDatabase();
    await db.transaction(async (tx) => {
      await openAccountIn(tx, ownerId, await readSettings(tx));
    });
    const answer = await startCheckout(db, ownerId, productId, checkoutUrls(req));
    if (!answer.ok) {
      const [status, message] = REFUSALS[answer.reason];
      return ownerJson(
        { success: false, errorCode: 'INVALID_REQUEST', reason: answer.reason, error: message },
        status,
        headers,
      );
    }
    return ownerJson(
      { success: true, paymentId: answer.paymentId, redirectUrl: answer.redirectUrl },
      200,
      headers,
    );
  });
}
