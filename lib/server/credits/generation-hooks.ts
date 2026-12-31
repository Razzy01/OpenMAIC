/**
 * Credits for classroom generation, through upstream's generation run hooks
 * (`lib/server/generation-run-hooks`): `authorizeStart` holds the price of a
 * classroom inside the transaction that creates the run, so the run exists
 * exactly when its credits are held, and a student without enough credits
 * gets `402 INSUFFICIENT_CREDITS` with nothing started.
 *
 * How the hold ends is decided from the run row (./settle.ts). Run events only
 * make that happen sooner: they are best effort by contract, so the periodic
 * reconciler is what guarantees every hold is settled.
 */
import type { GenerationRunHooks } from '@/lib/server/generation-run-hooks';

import { holdCreditsIn, openAccountIn, readSettings } from './ledger';
import { settleOpenHolds } from './settle';
import { creditDatabase } from './store';

export const INSUFFICIENT_CREDITS = 'INSUFFICIENT_CREDITS';

export function insufficientCreditsMessage(needed: number, balance: number): string {
  return `This needs ${needed} credits and you have ${balance}. Top up to continue.`;
}

export function runHoldId(runId: string): string {
  return `run:${runId}`;
}

export const creditGenerationRunHooks: GenerationRunHooks = {
  name: 'studyzi-credits',

  async authorizeStart({ runId, ownerId, tx }) {
    // Provisioned on its own connection, before this transaction touches the
    // tables: a cached no-op after the first start.
    await creditDatabase();
    await openAccountIn(tx, ownerId, await readSettings(tx));
    const hold = await holdCreditsIn(tx, {
      holdId: runHoldId(runId),
      ownerId,
      action: 'classroom',
      subjectKind: 'generation-run',
      subjectId: runId,
    });
    if (!hold.ok) {
      return {
        allow: false,
        status: 402,
        code: INSUFFICIENT_CREDITS,
        message: insufficientCreditsMessage(hold.needed, hold.balance),
      };
    }
    return hold.holdId ? { allow: true, attributes: { creditHold: hold.holdId } } : { allow: true };
  },

  async onRunEvent(event) {
    if (event.type !== 'completed' && event.type !== 'ended') return;
    if (!event.attributes.creditHold) return;
    await settleOpenHolds(await creditDatabase(), { runId: event.runId });
  },
};
