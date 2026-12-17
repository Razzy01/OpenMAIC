/**
 * The addresses a checkout hands the payment provider. `APP_PUBLIC_URL` (the
 * site's public address, e.g. https://studyzi.com) is used when set, so a
 * forged Host header can never change them; otherwise the request's own
 * address, which is right behind a tunnel or a single proxy.
 */
import type { NextRequest } from 'next/server';

import { requestOrigin } from '@/lib/server/media-origin';

import type { CheckoutUrls } from './payment-sync';

export function publicOrigin(req: NextRequest, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.APP_PUBLIC_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) return configured.replace(/\/+$/, '');
  return requestOrigin(req).replace(/\/+$/, '');
}

export function checkoutUrls(req: NextRequest): CheckoutUrls {
  const origin = publicOrigin(req);
  return {
    resultUrl: `${origin}/api/payments/pesepay/result`,
    returnUrl: (paymentId) =>
      `${origin}/workspace?view=credits&payment=${encodeURIComponent(paymentId)}`,
  };
}
