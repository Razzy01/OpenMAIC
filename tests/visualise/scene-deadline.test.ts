import { describe, expect, test } from 'vitest';
import { STEP_DEADLINES_MS, sceneContentDeadlineMs } from '@/lib/server/generation/run/deadline';

describe('scene content budget', () => {
  test('a Visualise video scene gets its longer budget', () => {
    expect(sceneContentDeadlineMs({ widgetType: 'visualise' })).toBe(
      STEP_DEADLINES_MS.visualiseSceneContent,
    );
    // Live runs took 5 to 7 minutes per video: the budget must cover that.
    expect(STEP_DEADLINES_MS.visualiseSceneContent).toBeGreaterThanOrEqual(10 * 60_000);
  });

  test('every other scene keeps the plain budget', () => {
    for (const outline of [
      undefined,
      {},
      { widgetType: 'simulation' },
      { widgetType: 'diagram' },
    ]) {
      expect(sceneContentDeadlineMs(outline)).toBe(STEP_DEADLINES_MS.sceneContent);
    }
  });
});
