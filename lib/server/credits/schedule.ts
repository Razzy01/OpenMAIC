/**
 * The credit reconciler: once a minute, settle every hold whose work has ended
 * (./settle.ts). Started from `instrumentation.ts` when credits are on; one
 * per process, which is safe with several processes because settling a hold is
 * idempotent under the owner's credit lock.
 */
import { createLogger } from '@/lib/logger';

import { settleOpenHolds } from './settle';
import { creditDatabase } from './store';

const log = createLogger('Credits');

export const RECONCILE_INTERVAL_MS = 60_000;

export interface CreditReconcilerHandle {
  stop(): void;
}

export function startCreditReconciler(): CreditReconcilerHandle {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const settled = await settleOpenHolds(await creditDatabase());
      if (settled) log.info(`Settled ${settled} credit hold(s)`);
    } catch (error) {
      log.warn('Credit reconciler pass failed; retrying next minute:', error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), RECONCILE_INTERVAL_MS);
  timer.unref?.();
  return {
    stop() {
      clearInterval(timer);
    },
  };
}
