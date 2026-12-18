/**
 * Admin: bonus codes.
 *
 * POST  `{ code, credits, validDays?, expiresAt?, maxUses?, note? }` creates one.
 * PATCH `{ code, active }` switches one on or off. A code is never deleted:
 *       who redeemed it stays on record.
 */
import type { NextRequest } from 'next/server';

import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { createCode, listCodes, setCodeActive } from '@/lib/server/credits/admin';
import { jsonBody, withCreditAdmin } from '@/lib/server/credits/admin-route';

export const runtime = 'nodejs';

const REASONS = {
  'invalid-code': 'A code is 3 to 40 letters, digits, dashes or underscores',
  'invalid-credits': 'Credits must be a whole number from 1 to 100000',
  'invalid-limits': 'Check the expiry, the days the credits last and the use limit',
  exists: 'That code already exists',
} as const;

function optionalInt(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  return typeof value === 'number' ? value : Number.NaN;
}

export async function POST(req: NextRequest) {
  return withCreditAdmin(req, async ({ db, actor }, headers) => {
    const body = await jsonBody(req);
    if (!body || typeof body.code !== 'string' || typeof body.credits !== 'number') {
      return ownerApiError('MISSING_REQUIRED_FIELD', 400, 'code and credits are required', headers);
    }
    const result = await createCode(
      db.pool,
      {
        code: body.code,
        credits: body.credits,
        validDays: optionalInt(body.validDays),
        maxUses: optionalInt(body.maxUses),
        expiresAt: typeof body.expiresAt === 'string' && body.expiresAt ? body.expiresAt : null,
        note: typeof body.note === 'string' ? body.note : null,
      },
      actor,
    );
    if (!result.ok) {
      return ownerApiError(
        'INVALID_REQUEST',
        result.reason === 'exists' ? 409 : 400,
        REASONS[result.reason],
        headers,
      );
    }
    return ownerJson(
      { success: true, code: result.code, codes: await listCodes(db.pool) },
      201,
      headers,
    );
  });
}

export async function PATCH(req: NextRequest) {
  return withCreditAdmin(req, async ({ db }, headers) => {
    const body = await jsonBody(req);
    if (!body || typeof body.code !== 'string' || typeof body.active !== 'boolean') {
      return ownerApiError('MISSING_REQUIRED_FIELD', 400, 'code and active are required', headers);
    }
    if (!(await setCodeActive(db.pool, body.code, body.active))) {
      return ownerApiError('INVALID_REQUEST', 404, 'No such code', headers);
    }
    return ownerJson({ success: true, codes: await listCodes(db.pool) }, 200, headers);
  });
}
