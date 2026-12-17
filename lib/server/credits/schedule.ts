/**
 * The credit reconciler: once a minute, settle every hold whose work has ended
 * (./settle.ts), and check open payments with the payment provider
 * (./payment-sync.ts), whose callback is sent only once. Started from `instrumentation.ts` when credits are on; one
 * per process, which is safe with several processes because settling a hold is
 * idempotent under the owner's credit lock.
 */
import { createLogger } from '@/lib/logger';

import { syncOpenPayments } from './payment-sync';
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
      const db = await creditDatabase();
      const settled = await settleOpenHolds(db);
      if (settled) log.info(`Settled ${settled} credit hold(s)`);
      const payments = await syncOpenPayments(db);
      if (payments) log.info(`Settled ${payments} payment(s)`);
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
