/**
 * Settling holds whose work ended without anyone settling them in person.
 *
 * - Classroom runs: the run row is the record of how the work ended, so a hold
 *   is settled from it. `completed` is charged; `ended` is charged when the
 *   run made at least one scene (the student has a classroom to use) and
 *   refunded when it made none. Every other state is still in progress: a
 *   paused run can be retried, so its hold stays.
 * - Videos and whiteboard lessons are settled by the request or job that made
 *   them. A hold still open long after any such job could still be running
 *   belongs to work lost with its process (a restart), and is refunded.
 *
 * Settling is idempotent and takes the owner's credit lock, so the reconciler,
 * a run event and a balance read may all try at once.
 */
import type { Queryable } from '@openmaic/storage/document/pg';

import { createLogger } from '@/lib/logger';

import { settleHoldIn, type SettleOutcome } from './ledger';
import type { CreditDatabase } from './store';

const log = createLogger('Credits');

/** After this, an open video hold belongs to a job that is gone. */
export const VIDEO_HOLD_STALE_MS = 30 * 60 * 1000;
/** After this, an open whiteboard-lesson hold belongs to a request that is gone. */
export const LESSON_HOLD_STALE_MS = 15 * 60 * 1000;
/** A run hold with no run row after this was never committed with one. */
export const ORPHAN_RUN_HOLD_MS = 10 * 60 * 1000;

/** How a run's state settles its hold; `undefined` while the run can still go on. */
export function outcomeForRun(
  run: { state: string; scenes_completed: number | string } | undefined,
  holdAgeMs: number,
): SettleOutcome | undefined {
  if (!run) return holdAgeMs > ORPHAN_RUN_HOLD_MS ? 'released' : undefined;
  if (run.state === 'completed') return 'captured';
  if (run.state === 'ended') return Number(run.scenes_completed) > 0 ? 'captured' : 'released';
  return undefined;
}

async function generationRunsExist(queryable: Queryable): Promise<boolean> {
  const { rows } = await queryable.query<{ found: string | null }>(
    `SELECT to_regclass('generation_runs')::text AS found`,
  );
  return !!rows[0]?.found;
}

type OpenHold = {
  id: string;
  subject_kind: string;
  subject_id: string;
  age_ms: number | string;
};

/**
 * Settle every open hold that can be settled now, or only `ownerId`'s, or only
 * the hold for one run. Answers how many it settled.
 */
export async function settleOpenHolds(
  db: CreditDatabase,
  scope: { ownerId?: string; runId?: string } = {},
): Promise<number> {
  const filters = [`status = 'held'`];
  const params: unknown[] = [];
  if (scope.ownerId) {
    params.push(scope.ownerId);
    filters.push(`owner_id = $${params.length}`);
  }
  if (scope.runId) {
    params.push(scope.runId);
    filters.push(`subject_kind = 'generation-run' AND subject_id = $${params.length}`);
  }
  const { rows: holds } = await db.pool.query<OpenHold>(
    `SELECT id, subject_kind, subject_id,
            EXTRACT(EPOCH FROM (now() - created_at)) * 1000 AS age_ms
     FROM credit_holds WHERE ${filters.join(' AND ')}
     ORDER BY created_at LIMIT 500`,
    params,
  );
  if (!holds.length) return 0;

  const runIds = holds.filter((h) => h.subject_kind === 'generation-run').map((h) => h.subject_id);
  const runs = new Map<string, { state: string; scenes_completed: number }>();
  if (runIds.length && (await generationRunsExist(db.pool))) {
    const { rows } = await db.pool.query<{ id: string; state: string; scenes_completed: number }>(
      'SELECT id, state, scenes_completed FROM generation_runs WHERE id = ANY($1::text[])',
      [runIds],
    );
    for (const row of rows) runs.set(row.id, row);
  }

  let settled = 0;
  for (const hold of holds) {
    const age = Number(hold.age_ms);
    let outcome: SettleOutcome | undefined;
    let note: string | undefined;
    if (hold.subject_kind === 'generation-run') {
      outcome = outcomeForRun(runs.get(hold.subject_id), age);
      note = outcome === 'released' ? 'Classroom was not made' : undefined;
    } else if (hold.subject_kind === 'visualise-video' && age > VIDEO_HOLD_STALE_MS) {
      outcome = 'released';
      note = 'Video was not finished';
    } else if (hold.subject_kind === 'visualise-lesson' && age > LESSON_HOLD_STALE_MS) {
      outcome = 'released';
      note = 'Lesson was not finished';
    }
    if (!outcome) continue;
    try {
      const changed = await db.transaction((tx) => settleHoldIn(tx, hold.id, outcome, note));
      if (changed) settled += 1;
    } catch (error) {
      log.warn(`Could not settle credit hold ${hold.id}:`, error);
    }
  }
  return settled;
}

/**
 * Settle one hold now, retrying briefly: used where the work just ended in
 * this process. A hold left open after the retries is settled by the
 * reconciler (a video or lesson hold is then refunded when it goes stale).
 */
export async function settleHoldSoon(
  db: CreditDatabase,
  holdId: string,
  outcome: SettleOutcome,
  note?: string,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await db.transaction((tx) => settleHoldIn(tx, holdId, outcome, note));
      return;
    } catch (error) {
      if (attempt === 2) log.warn(`Could not settle credit hold ${holdId}:`, error);
      else await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}
