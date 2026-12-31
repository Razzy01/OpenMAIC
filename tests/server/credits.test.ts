/**
 * Studyzi credits without a database: when charging is on, how a run's end
 * settles its hold, and which bonus codes are well-formed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CODE_PATTERN, normalizeCode, topupExpiry } from '@/lib/server/credits/ledger';
import {
  EMPTY_STAGE_HOLD_MS,
  MISSING_STAGE_HOLD_MS,
  ORPHAN_RUN_HOLD_MS,
  outcomeForAgentStage,
  outcomeForRun,
} from '@/lib/server/credits/settle';
import { isCreditsEnabled } from '@/lib/server/credits/store';

describe('isCreditsEnabled', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('needs CREDITS_ENABLED=true and student accounts', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
    expect(isCreditsEnabled({ ...process.env, CREDITS_ENABLED: 'true' })).toBe(true);
    expect(isCreditsEnabled({ ...process.env, CREDITS_ENABLED: ' TRUE ' })).toBe(true);
    expect(isCreditsEnabled({ ...process.env, CREDITS_ENABLED: 'false' })).toBe(false);
    expect(isCreditsEnabled({ ...process.env, CREDITS_ENABLED: undefined })).toBe(false);
  });

  it('stays off without student accounts', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
    expect(isCreditsEnabled({ ...process.env, CREDITS_ENABLED: 'true' })).toBe(false);
  });
});

describe('outcomeForRun', () => {
  it('charges a completed run', () => {
    expect(outcomeForRun({ state: 'completed', scenes_completed: 8 }, 0)).toBe('captured');
  });

  it('charges an ended run that made something, refunds one that made nothing', () => {
    expect(outcomeForRun({ state: 'ended', scenes_completed: 2 }, 0)).toBe('captured');
    expect(outcomeForRun({ state: 'ended', scenes_completed: '0' }, 0)).toBe('released');
  });

  it('waits while the run can still go on', () => {
    for (const state of [
      'preparing',
      'outlining',
      'awaiting_outline_confirmation',
      'generating',
      'paused',
    ]) {
      expect(
        outcomeForRun({ state, scenes_completed: 1 }, 10 * ORPHAN_RUN_HOLD_MS),
      ).toBeUndefined();
    }
  });

  it('refunds a hold whose run is gone, after a grace period', () => {
    expect(outcomeForRun(undefined, 1000)).toBeUndefined();
    expect(outcomeForRun(undefined, ORPHAN_RUN_HOLD_MS + 1)).toBe('released');
  });
});

describe('bonus codes', () => {
  it('match without regard to case or spaces', () => {
    expect(normalizeCode('  studyzi-join ')).toBe('STUDYZI-JOIN');
  });

  it('are 3 to 40 letters, digits, dashes and underscores', () => {
    for (const code of ['ABC', 'STUDYZI-JOIN', 'EXAMS_2027', 'A'.repeat(40)]) {
      expect(CODE_PATTERN.test(code)).toBe(true);
    }
    for (const code of ['AB', '-ABC', 'A B', 'ÄBC', 'A'.repeat(41), "A';--"]) {
      expect(CODE_PATTERN.test(code)).toBe(false);
    }
  });
});

describe('topupExpiry', () => {
  it('is the given number of days later', () => {
    const now = new Date('2026-12-17T00:00:00Z');
    expect(topupExpiry(365, now).toISOString()).toBe('2027-12-17T00:00:00.000Z');
  });
});

describe('outcomeForAgentStage', () => {
  it('charges a classroom with a page, whatever its age', () => {
    expect(outcomeForAgentStage({ scenes: 1 }, 0)).toBe('captured');
  });

  it('waits for the first page, then refunds', () => {
    expect(outcomeForAgentStage({ scenes: 0 }, EMPTY_STAGE_HOLD_MS - 1)).toBeUndefined();
    expect(outcomeForAgentStage({ scenes: 0 }, EMPTY_STAGE_HOLD_MS + 1)).toBe('released');
  });

  it('treats a deleted classroom as missing unless it already had a page', () => {
    expect(outcomeForAgentStage({ scenes: 0, deleted: true }, MISSING_STAGE_HOLD_MS + 1)).toBe(
      'released',
    );
    expect(outcomeForAgentStage({ scenes: 2, deleted: true }, 0)).toBe('captured');
  });

  it('refunds a classroom that was never saved or was deleted', () => {
    expect(outcomeForAgentStage(undefined, MISSING_STAGE_HOLD_MS - 1)).toBeUndefined();
    expect(outcomeForAgentStage(undefined, MISSING_STAGE_HOLD_MS + 1)).toBe('released');
  });
});
