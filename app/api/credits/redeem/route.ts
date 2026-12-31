/**
 * POST /api/credits/redeem `{ code }`: add a bonus code's credits to the
 * signed-in student's balance. Each student can use each code once. Attempts
 * are limited per student, so codes cannot be guessed by trying many.
 */
import type { NextRequest } from 'next/server';

import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import {
  openAccountIn,
  readBalance,
  readSettings,
  redeemCodeIn,
} from '@/lib/server/credits/ledger';
import { creditDatabase, isCreditsEnabled } from '@/lib/server/credits/store';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

/** At most this many redeem attempts per student per window, in this process. */
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 10 * 60 * 1000;
const attempts = new Map<string, number[]>();

function allowAttempt(ownerId: string, now = Date.now()): boolean {
  const recent = (attempts.get(ownerId) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(ownerId, recent);
    return false;
  }
  recent.push(now);
  attempts.set(ownerId, recent);
  if (attempts.size > 10_000) {
    for (const [key, times] of attempts) {
      if (times.every((at) => now - at >= WINDOW_MS)) attempts.delete(key);
    }
  }
  return true;
}

const REASONS = {
  unknown: 'That code is not valid.',
  expired: 'That code has expired.',
  'used-up': 'That code has been used up.',
  'already-redeemed': 'You have already used that code.',
} as const;

export async function POST(req: NextRequest) {
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    if (!isCreditsEnabled()) {
      return ownerApiError('INVALID_REQUEST', 409, 'Credits are not switched on', headers);
    }
    const body = (await req.json().catch(() => null)) as { code?: unknown } | null;
    const code = typeof body?.code === 'string' ? body.code.slice(0, 64) : '';
    if (!code.trim()) {
      return ownerApiError('MISSING_REQUIRED_FIELD', 400, 'Enter a code', headers);
    }
    if (!allowAttempt(ownerId)) {
      return ownerApiError(
        'RATE_LIMITED',
        429,
        'Too many tries. Wait a few minutes and try again.',
        headers,
      );
    }
    const db = await creditDatabase();
    const result = await db.transaction(async (tx) => {
      const settings = await readSettings(tx);
      await openAccountIn(tx, ownerId, settings);
      return redeemCodeIn(tx, ownerId, code, settings);
    });
    if (!result.ok) {
      return ownerJson(
        {
          success: false,
          errorCode: 'INVALID_REQUEST',
          reason: result.reason,
          error: REASONS[result.reason],
        },
        400,
        headers,
      );
    }
    const balance = await readBalance(db.pool, ownerId);
    return ownerJson(
      { success: true, credits: result.credits, expiresAt: result.expiresAt, balance },
      200,
      headers,
    );
  });
}
