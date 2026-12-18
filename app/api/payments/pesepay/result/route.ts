/**
 * POST /api/payments/pesepay/result: Pesepay's result callback. It carries
 * the integration key in `Authorization` and a plain-JSON body naming the
 * transaction. It is only a prompt: the status is read back from Pesepay
 * before anything changes, so a forged callback can do nothing. Answered 200
 * quickly in every handled case (Pesepay does not retry, and the reconciler
 * checks open payments anyway).
 *
 * Signed-out by design (Pesepay is not a student): middleware lets this one
 * path through.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { createLogger } from '@/lib/logger';
import { PESEPAY, refreshPayment } from '@/lib/server/credits/payment-sync';
import { findPaymentByProviderRef, readPayment } from '@/lib/server/credits/payments';
import { creditDatabase, isCreditsEnabled } from '@/lib/server/credits/store';
import { isPesepayCallback, pesepayConfig } from '@/lib/server/payments/pesepay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = createLogger('Payments');

export async function POST(req: NextRequest) {
  const config = pesepayConfig();
  if (!config || !isCreditsEnabled()) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  if (!isPesepayCallback(req.headers.get('authorization'), config)) {
    log.warn('Refused a Pesepay callback without the integration key');
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as {
    referenceNumber?: unknown;
    merchantReference?: unknown;
  } | null;
  const referenceNumber =
    typeof body?.referenceNumber === 'string' ? body.referenceNumber.trim().slice(0, 120) : '';
  if (!referenceNumber) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    const db = await creditDatabase();
    let payment = await findPaymentByProviderRef(db.pool, PESEPAY, referenceNumber);
    if (!payment && typeof body?.merchantReference === 'string') {
      const byOurs = await readPayment(db.pool, body.merchantReference.slice(0, 80));
      if (byOurs?.providerRef === referenceNumber) payment = byOurs;
    }
    if (!payment) {
      log.warn(`Pesepay callback for an unknown transaction ${referenceNumber}`);
      return NextResponse.json({ ok: true });
    }
    await refreshPayment(db, payment, { force: true, config });
  } catch (error) {
    // The reconciler checks the payment again within minutes.
    log.warn(`Pesepay callback for ${referenceNumber} could not be handled now:`, error);
  }
  return NextResponse.json({ ok: true });
}
