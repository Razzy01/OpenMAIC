/**
 * Admin: one student.
 *
 * GET  -> the student, their balance, plan, payments and recent history.
 * POST `{ amount, reason }` adds (amount > 0) or removes (amount < 0) credits.
 *      The reason is required; it shows in the student's history and is kept
 *      with the admin's id.
 */
import type { NextRequest } from 'next/server';

import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { adjustCreditsIn, readStudent } from '@/lib/server/credits/admin';
import { jsonBody, withCreditAdmin } from '@/lib/server/credits/admin-route';
import { readBalance, readHistory, readSettings } from '@/lib/server/credits/ledger';
import { listPayments, readPlanStatus } from '@/lib/server/credits/payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ ownerId: string }>;
}

const REASONS = {
  'invalid-amount': 'The amount is a whole number of credits, not 0',
  'no-reason': 'Say why, for the student and the record',
  'unknown-student': 'No such student',
  'not-enough': 'The student has fewer credits than that',
} as const;

export async function GET(req: NextRequest, { params }: Params) {
  const { ownerId } = await params;
  return withCreditAdmin(req, async ({ db }, headers) => {
    const student = await readStudent(db.pool, ownerId);
    if (!student) return ownerApiError('INVALID_REQUEST', 404, 'No such student', headers);
    const [balance, history, plan, payments] = await Promise.all([
      readBalance(db.pool, ownerId),
      readHistory(db.pool, ownerId, 100),
      readPlanStatus(db.pool, ownerId),
      listPayments(db.pool, ownerId, 20),
    ]);
    return ownerJson({ success: true, student, balance, history, plan, payments }, 200, headers);
  });
}

export async function POST(req: NextRequest, { params }: Params) {
  const { ownerId } = await params;
  return withCreditAdmin(req, async ({ db, actor }, headers) => {
    const body = await jsonBody(req);
    const amount = typeof body?.amount === 'number' ? body.amount : Number.NaN;
    const reason = typeof body?.reason === 'string' ? body.reason : '';
    const result = await db.transaction(async (tx) =>
      adjustCreditsIn(tx, { ownerId, amount, reason, actor }, await readSettings(tx)),
    );
    if (!result.ok) {
      return ownerApiError(
        'INVALID_REQUEST',
        result.reason === 'unknown-student' ? 404 : 400,
        REASONS[result.reason],
        headers,
      );
    }
    const [balance, history] = await Promise.all([
      readBalance(db.pool, ownerId),
      readHistory(db.pool, ownerId, 100),
    ]);
    return ownerJson({ success: true, balance, history }, 200, headers);
  });
}
