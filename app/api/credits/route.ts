/**
 * GET /api/credits: the signed-in student's credits -- balance, what each
 * action costs, and recent history. The first read opens the account (and
 * grants the starter credits), and settles any of the student's holds whose
 * work has ended, so the balance shown is current.
 *
 * It also answers the plans and packs on sale (`store`, empty while Pesepay
 * is not configured), the student's monthly plan, and their open payments.
 *
 * With credits off it answers `{ enabled: false }`: everything is free.
 */
import type { NextRequest } from 'next/server';

import { supabaseForRequest } from '@/lib/auth/supabase-server';
import { createLogger } from '@/lib/logger';
import { ownerJson } from '@/lib/server/agent-runtime/route-response';
import { recordAccountDetails, type AccountDetails } from '@/lib/server/credits/admin';
import {
  listPrices,
  openAccountIn,
  readBalance,
  readHistory,
  readSettings,
} from '@/lib/server/credits/ledger';
import { listPayments, listProducts, readPlanStatus } from '@/lib/server/credits/payments';
import { settleOpenHolds } from '@/lib/server/credits/settle';
import { pesepayConfig } from '@/lib/server/payments/pesepay';
import { creditDatabase, isCreditsEnabled } from '@/lib/server/credits/store';
import { OWNER_ROLES } from '@/lib/server/identity/types';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

const log = createLogger('Credits');

/** The student's name, email and level from their verified session, for the admin's search. */
async function signedInDetails(): Promise<AccountDetails | null> {
  try {
    const supabase = await supabaseForRequest();
    const { data } = (await supabase?.auth.getClaims()) ?? { data: null };
    const claims = data?.claims as unknown as
      | {
          email?: unknown;
          user_metadata?: { full_name?: unknown; name?: unknown; level?: unknown };
        }
      | undefined;
    if (!claims) return null;
    const text = (value: unknown) =>
      typeof value === 'string' && value.trim() ? value.trim() : null;
    return {
      email: text(claims.email),
      // Google sign-ups carry their name as `full_name` and `name`.
      name: text(claims.user_metadata?.full_name) ?? text(claims.user_metadata?.name),
      level: text(claims.user_metadata?.level),
    };
  } catch (error) {
    log.warn('Could not read the signed-in details:', error);
    return null;
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withRequestOwner(req, async ({ ownerId, roles }, headers) => {
    if (!isCreditsEnabled()) return ownerJson({ success: true, enabled: false }, 200, headers);
    const db = await creditDatabase();
    await db.transaction(async (tx) => {
      await openAccountIn(tx, ownerId, await readSettings(tx));
    });
    const details = await signedInDetails();
    if (details) await recordAccountDetails(db.pool, ownerId, details);
    await settleOpenHolds(db, { ownerId });
    const selling = !!pesepayConfig();
    const [balance, prices, history, products, plan, payments] = await Promise.all([
      readBalance(db.pool, ownerId),
      listPrices(db.pool),
      readHistory(db.pool, ownerId, 30),
      selling ? listProducts(db.pool, { activeOnly: true }) : Promise.resolve([]),
      readPlanStatus(db.pool, ownerId),
      listPayments(db.pool, ownerId, 10),
    ]);
    const admin = roles.has(OWNER_ROLES.admin);
    const store = products.map((p) => ({
      id: p.id,
      kind: p.kind,
      name: p.name,
      description: p.description,
      credits: p.credits,
      priceCents: p.priceCents,
      currency: p.currency,
      periodDays: p.periodDays,
    }));
    const recentPayments = payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      productName: p.productName,
      credits: p.credits,
      priceCents: p.priceCents,
      currency: p.currency,
      status: p.status,
      createdAt: p.createdAt,
    }));
    return ownerJson(
      {
        success: true,
        enabled: true,
        admin,
        balance,
        prices,
        history,
        store,
        plan,
        payments: recentPayments,
      },
      200,
      headers,
    );
  });
}
