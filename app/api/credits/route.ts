/**
 * GET /api/credits: the signed-in student's credits -- balance, what each
 * action costs, and recent history. The first read opens the account (and
 * grants the starter credits), and settles any of the student's holds whose
 * work has ended, so the balance shown is current.
 *
 * With credits off it answers `{ enabled: false }`: everything is free.
 */
import type { NextRequest } from 'next/server';

import { ownerJson } from '@/lib/server/agent-runtime/route-response';
import {
  listPrices,
  openAccountIn,
  readBalance,
  readHistory,
  readSettings,
} from '@/lib/server/credits/ledger';
import { settleOpenHolds } from '@/lib/server/credits/settle';
import { creditDatabase, isCreditsEnabled } from '@/lib/server/credits/store';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    if (!isCreditsEnabled()) return ownerJson({ success: true, enabled: false }, 200, headers);
    const db = await creditDatabase();
    await db.transaction(async (tx) => {
      await openAccountIn(tx, ownerId, await readSettings(tx));
    });
    await settleOpenHolds(db, { ownerId });
    const [balance, prices, history] = await Promise.all([
      readBalance(db.pool, ownerId),
      listPrices(db.pool),
      readHistory(db.pool, ownerId, 30),
    ]);
    return ownerJson({ success: true, enabled: true, balance, prices, history }, 200, headers);
  });
}
