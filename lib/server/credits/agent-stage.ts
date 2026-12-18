/**
 * Credits for classrooms the chat assistant builds itself (`create_stage`,
 * then one `generate_scene` per page), which never go through a generation
 * run.
 *
 * - A new classroom holds the classroom price (`stage:<stageId>`) before it is
 *   saved; without enough credits it is not made. The reconciler charges the
 *   hold once the classroom has a page and refunds it when none comes (see
 *   `outcomeForAgentStage` in ./settle.ts).
 * - A refunded classroom that later gets its first page is charged again
 *   (`stage:<stageId>:2`, …), so an empty classroom cannot be kept for free
 *   pages later. A classroom that never had a hold (made before credits, or by
 *   a generation run, which has its own) is not charged here.
 * - `maxPagesPerClassroom` (0: no limit) caps the pages the assistant makes in
 *   one classroom.
 *
 * The answers carry a message for the assistant, which tells the student in
 * their own language.
 */
import type { Queryable } from '@openmaic/storage/document/pg';

import { createLogger } from '@/lib/logger';

import { holdCreditsIn, openAccountIn, priceOf, readSettings, type CreditSettings } from './ledger';
import { settleHoldSoon } from './settle';
import { creditDatabase, isCreditsEnabled } from './store';

const log = createLogger('Credits');

export const AGENT_STAGE_SUBJECT = 'agent-stage';

export function stageHoldId(stageId: string, attempt = 1): string {
  return attempt <= 1 ? `stage:${stageId}` : `stage:${stageId}:${attempt}`;
}

export type StageCreditAnswer =
  | { ok: true }
  | { ok: false; reason: 'no-credits'; needed: number; balance: number }
  | { ok: false; reason: 'page-limit'; limit: number; classroomPrice: number };

/** Hold the classroom price for a classroom about to be made. Idempotent per stage. */
export async function holdNewStageIn(
  tx: Queryable,
  ownerId: string,
  stageId: string,
): Promise<StageCreditAnswer & { holdId?: string | null }> {
  const hold = await holdCreditsIn(tx, {
    holdId: stageHoldId(stageId),
    ownerId,
    action: 'classroom',
    subjectKind: AGENT_STAGE_SUBJECT,
    subjectId: stageId,
  });
  if (!hold.ok)
    return { ok: false, reason: 'no-credits', needed: hold.needed, balance: hold.balance };
  return { ok: true, holdId: hold.holdId };
}

/**
 * May the assistant add a page to a classroom that has `pages` pages now?
 * `newPage` is false when the call replaces an existing page.
 */
export async function checkNewPageIn(
  tx: Queryable,
  ownerId: string,
  stageId: string,
  page: { pages: number; newPage: boolean },
  settings: CreditSettings,
): Promise<StageCreditAnswer> {
  if (!page.newPage) return { ok: true };
  const limit = settings.maxPagesPerClassroom;
  if (limit > 0 && page.pages >= limit) {
    return {
      ok: false,
      reason: 'page-limit',
      limit,
      classroomPrice: await priceOf(tx, 'classroom'),
    };
  }
  if (page.pages > 0) return { ok: true };

  // The first page of a classroom: is its price held or paid?
  const { rows } = await tx.query<{ status: string }>(
    `SELECT status FROM credit_holds
     WHERE owner_id = $1 AND subject_kind = $2 AND subject_id = $3`,
    [ownerId, AGENT_STAGE_SUBJECT, stageId],
  );
  if (!rows.length || rows.some((row) => row.status !== 'released')) return { ok: true };
  const hold = await holdCreditsIn(tx, {
    holdId: stageHoldId(stageId, rows.length + 1),
    ownerId,
    action: 'classroom',
    subjectKind: AGENT_STAGE_SUBJECT,
    subjectId: stageId,
  });
  if (!hold.ok)
    return { ok: false, reason: 'no-credits', needed: hold.needed, balance: hold.balance };
  return { ok: true };
}

/** What the assistant is told when a classroom or page is refused. */
export function stageRefusalMessage(answer: Exclude<StageCreditAnswer, { ok: true }>): string {
  if (answer.reason === 'page-limit') {
    // A new classroom costs the student credits, so the assistant must not
    // make one on its own to fit the rest in.
    const cost =
      answer.classroomPrice > 0
        ? `A new classroom costs ${answer.classroomPrice} credits`
        : 'A new classroom can hold the rest';
    return `This classroom already has the most pages allowed (${answer.limit}); the page was not made. Stop building now. Do NOT create another classroom yourself. Tell the student the classroom is full. ${cost}: make one only if the student asks you to in a new message.`;
  }
  return `The student does not have enough Studyzi credits: a classroom costs ${answer.needed} credits and they have ${answer.balance}. Nothing was made. Tell them, and that they can get more on the Credits page in the sidebar. Do not try again.`;
}

// ---- For the tools -------------------------------------------------------------

export type ChargeNewStage = (
  stageId: string,
) => Promise<{ ok: true; undo: () => Promise<void> } | { ok: false; message: string }>;

export type CheckNewPage = (
  stageId: string,
  page: { pages: number; newPage: boolean },
) => Promise<{ ok: true } | { ok: false; message: string }>;

const NOTHING = async () => undefined;

/** `create_stage`'s charge for `ownerId`; undefined with credits off. */
export function stageCharger(ownerId: string): ChargeNewStage | undefined {
  if (!isCreditsEnabled()) return undefined;
  return async (stageId) => {
    const db = await creditDatabase();
    const answer = await db.transaction(async (tx) => {
      await openAccountIn(tx, ownerId, await readSettings(tx));
      return holdNewStageIn(tx, ownerId, stageId);
    });
    if (!answer.ok) return { ok: false, message: stageRefusalMessage(answer) };
    const holdId = answer.holdId;
    if (!holdId) return { ok: true, undo: NOTHING };
    return {
      ok: true,
      // The classroom was not saved after all: give the credits back now.
      undo: () => settleHoldSoon(db, holdId, 'released', 'Classroom was not made'),
    };
  };
}

/** `generate_scene`'s and `duplicate_scene`'s check for `ownerId`; undefined with credits off. */
export function pageChecker(ownerId: string): CheckNewPage | undefined {
  if (!isCreditsEnabled()) return undefined;
  return async (stageId, page) => {
    try {
      const db = await creditDatabase();
      const answer = await db.transaction(async (tx) =>
        checkNewPageIn(tx, ownerId, stageId, page, await readSettings(tx)),
      );
      return answer.ok ? { ok: true } : { ok: false, message: stageRefusalMessage(answer) };
    } catch (error) {
      // The credit store is down: refuse rather than make pages for free.
      log.error('Could not check credits for a new page:', error);
      return {
        ok: false,
        message:
          'Studyzi could not check credits just now, so the page was not made. Tell the student to try again in a minute.',
      };
    }
  };
}
