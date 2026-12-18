import { describe, expect, test } from 'vitest';
import { STEP_DEADLINES_MS, sceneContentDeadlineMs } from '@/lib/server/generation/run/deadline';

describe('scene content budget', () => {
  test('a Visualise video scene gets its longer budget', () => {
    expect(sceneContentDeadlineMs({ widgetType: 'visualise' }, 300_000)).toBe(
      STEP_DEADLINES_MS.visualiseSceneContent,
    );
    // Live runs took 5 to 7 minutes per video: the budget must cover that.
    expect(STEP_DEADLINES_MS.visualiseSceneContent).toBeGreaterThanOrEqual(10 * 60_000);
  });

  test('a configured budget longer than the video one wins for videos too', () => {
    expect(sceneContentDeadlineMs({ widgetType: 'visualise' }, 1_800_000)).toBe(1_800_000);
  });

  test('every other scene keeps the configured budget', () => {
    for (const outline of [
      undefined,
      {},
      { widgetType: 'simulation' },
      { widgetType: 'diagram' },
    ]) {
      expect(sceneContentDeadlineMs(outline, 300_000)).toBe(300_000);
      expect(sceneContentDeadlineMs(outline, 600_000)).toBe(600_000);
    }
  });
});
