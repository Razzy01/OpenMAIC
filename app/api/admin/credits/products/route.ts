/**
 * Admin: the monthly plans and top-up packs students can buy.
 *
 * GET   every product, sold or not, and the most recent payments.
 * POST  `{ kind, name, description?, credits, priceCents, periodDays?, sort? }`
 *       adds one.
 * PATCH `{ id, ...fields }` changes one (`active: false` stops selling it).
 *       A product is never deleted: past payments name it.
 */
import type { NextRequest } from 'next/server';

import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { jsonBody, withCreditAdmin } from '@/lib/server/credits/admin-route';
import { listPayments, listProducts, saveProduct } from '@/lib/server/credits/payments';
import { pesepayConfig } from '@/lib/server/payments/pesepay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REASONS = {
  'invalid-kind': 'Choose a monthly plan or a top-up pack',
  'invalid-name': 'A name is 1 to 60 characters',
  'invalid-credits': 'Credits must be a whole number from 1 to 100000',
  'invalid-price': 'The price must be above 0',
  'invalid-period': 'A plan lasts 1 to 366 days',
  'unknown-product': 'No such product',
} as const;

function paymentsSetup() {
  const config = pesepayConfig();
  return config ? { configured: true, live: config.live } : { configured: false, live: false };
}

export async function GET(req: NextRequest) {
  return withCreditAdmin(req, async ({ db }, headers) => {
    const [products, payments] = await Promise.all([
      listProducts(db.pool),
      listPayments(db.pool, null, 30),
    ]);
    return ownerJson({ success: true, products, payments, pesepay: paymentsSetup() }, 200, headers);
  });
}

async function save(req: NextRequest, creating: boolean) {
  return withCreditAdmin(req, async ({ db, actor }, headers) => {
    const body = await jsonBody(req);
    if (!body)
      return ownerApiError('MISSING_REQUIRED_FIELD', 400, 'A JSON body is required', headers);
    const id = creating ? null : typeof body.id === 'string' ? body.id : '';
    if (!creating && !id) {
      return ownerApiError('MISSING_REQUIRED_FIELD', 400, 'id is required', headers);
    }
    const result = await saveProduct(db.pool, id, body, actor);
    if (!result.ok) {
      return ownerJson(
        {
          success: false,
          errorCode: 'INVALID_REQUEST',
          reason: result.reason,
          error: REASONS[result.reason],
        },
        result.reason === 'unknown-product' ? 404 : 400,
        headers,
      );
    }
    return ownerJson({ success: true, product: result.product }, creating ? 201 : 200, headers);
  });
}

export async function POST(req: NextRequest) {
  return save(req, true);
}

export async function PATCH(req: NextRequest) {
  return save(req, false);
}
