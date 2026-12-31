/**
 * Credits for work a route starts itself (a Visualise video, a whiteboard
 * lesson): hold the price before the work starts, then settle the hold when
 * it ends. With credits off every call is free and touches nothing.
 */
import { randomUUID } from 'node:crypto';

import {
  holdCreditsIn,
  openAccountIn,
  readSettings,
  type CreditAction,
  type CreditSubjectKind,
} from './ledger';
import { settleHoldSoon } from './settle';
import { creditDatabase, isCreditsEnabled } from './store';

export interface HeldWork {
  /** The work was delivered: keep the credits spent. */
  delivered(): Promise<void>;
  /** The work failed or was never started: give the credits back. */
  refund(note?: string): Promise<void>;
}

export type HoldForWork =
  | { ok: true; work: HeldWork }
  | { ok: false; needed: number; balance: number };

const FREE: HeldWork = {
  delivered: async () => undefined,
  refund: async () => undefined,
};

export async function holdForWork(
  ownerId: string,
  action: CreditAction,
  subjectKind: CreditSubjectKind,
): Promise<HoldForWork> {
  if (!isCreditsEnabled()) return { ok: true, work: FREE };
  const db = await creditDatabase();
  const subjectId = randomUUID();
  const hold = await db.transaction(async (tx) => {
    await openAccountIn(tx, ownerId, await readSettings(tx));
    return holdCreditsIn(tx, {
      holdId: `${subjectKind}:${subjectId}`,
      ownerId,
      action,
      subjectKind,
      subjectId,
    });
  });
  if (!hold.ok) return hold;
  const holdId = hold.holdId;
  if (!holdId) return { ok: true, work: FREE };
  let settled = false;
  return {
    ok: true,
    work: {
      async delivered() {
        if (settled) return;
        settled = true;
        await settleHoldSoon(db, holdId, 'captured');
      },
      async refund(note) {
        if (settled) return;
        settled = true;
        await settleHoldSoon(db, holdId, 'released', note);
      },
    },
  };
}
