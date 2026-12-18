/**
 * GET /api/credits/payments/:paymentId: one of the signed-in student's
 * payments. While it is open, Pesepay is asked for its status first, so a
 * student coming back from the checkout sees the result at once.
 */
import type { NextRequest } from 'next/server';

import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { refreshPayment } from '@/lib/server/credits/payment-sync';
import { readPayment } from '@/lib/server/credits/payments';
import { creditDatabase, isCreditsEnabled } from '@/lib/server/credits/store';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, context: { params: Promise<{ paymentId: string }> }) {
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    if (!isCreditsEnabled()) {
      return ownerApiError('INVALID_REQUEST', 409, 'Credits are not switched on', headers);
    }
    const { paymentId } = await context.params;
    const db = await creditDatabase();
    const found = await readPayment(db.pool, paymentId.slice(0, 80), ownerId);
    if (!found) return ownerApiError('INVALID_REQUEST', 404, 'No such payment', headers);
    const payment = await refreshPayment(db, found);
    return ownerJson(
      {
        success: true,
        payment: {
          id: payment.id,
          kind: payment.kind,
          productName: payment.productName,
          credits: payment.credits,
          priceCents: payment.priceCents,
          currency: payment.currency,
          status: payment.status,
          periodEndsAt: payment.periodEndsAt,
          createdAt: payment.createdAt,
        },
      },
      200,
      headers,
    );
  });
}
