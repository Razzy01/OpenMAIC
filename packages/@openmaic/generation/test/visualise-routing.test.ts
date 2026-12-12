import { describe, expect, test, vi } from 'vitest';
import type { WidgetConfigBase } from '@openmaic/dsl';

import {
  applyOutlineFallbacks,
  buildOutlinePrompt,
  generateSceneActions,
  generateSceneContent,
  visualiseActions,
} from '@openmaic/generation';
import type {
  AICallFn,
  GeneratedInteractiveContent,
  SceneOutline,
  VisualiseGenerator,
} from '@openmaic/generation';

const noModel: AICallFn = async () => {
  throw new Error('no widget prompt should run for a Visualise scene');
};

function visualiseOutline(): SceneOutline {
  return {
    id: 'scene-visualise',
    type: 'interactive',
    title: 'How a DC motor keeps turning',
    description: 'The coil turns between two magnets.',
    keyPoints: ['Force on a current in a field', 'The commutator flips the current'],
    order: 2,
    widgetType: 'visualise',
    widgetOutline: { concept: 'DC motor', picture: 'the coil turning half a turn at a time' },
  } as SceneOutline;
}

const PAGE = '<!doctype html><html><body><div data-composition-id="main"></div></body></html>';
const CONFIG: WidgetConfigBase = {
  type: 'visualise',
  duration: 12,
  steps: [
    { say: 'Here is the coil.', start: 0, end: 5 },
    { say: '  ', start: 5, end: 6 },
    { say: 'Current flows, and it turns.', start: 6, end: 12 },
  ],
};

describe('visualise scenes', () => {
  test('the host makes the video; the package places it as a visualise widget', async () => {
    const generateVisualise = vi.fn<VisualiseGenerator>(async () => ({
      html: PAGE,
      widgetConfig: CONFIG,
    }));
    const content = (await generateSceneContent(visualiseOutline(), noModel, {
      generateVisualise,
      languageDirective: 'Speak English.',
    })) as GeneratedInteractiveContent | null;

    expect(content).toEqual({ html: PAGE, widgetType: 'visualise', widgetConfig: CONFIG });
    expect(generateVisualise).toHaveBeenCalledWith(
      expect.objectContaining({ widgetType: 'visualise' }),
      'Speak English.',
    );
  });

  test('without a video generator, or when the video fails, there is no content', async () => {
    const failures: string[] = [];
    await expect(
      generateSceneContent(visualiseOutline(), noModel, {
        onFailure: (f) => failures.push(f.code),
      }),
    ).resolves.toBeNull();
    await expect(
      generateSceneContent(visualiseOutline(), noModel, {
        generateVisualise: async () => null,
        onFailure: (f) => failures.push(f.code),
      }),
    ).resolves.toBeNull();
    expect(failures).toEqual(['prompt-unavailable', 'invalid-model-output']);
  });

  test('each step plays its stretch of the video while the teacher says its line, with no model call', async () => {
    const actions = await generateSceneActions(
      visualiseOutline(),
      { html: PAGE, widgetType: 'visualise', widgetConfig: CONFIG },
      noModel,
    );
    expect(actions.map((a) => ('text' in a ? a.text : 'state' in a ? a.state : a.type))).toEqual([
      { visualise: { step: 1, start: 0, end: 5 } },
      'Here is the coil.',
      { visualise: { step: 3, start: 6, end: 12 } },
      'Current flows, and it turns.',
    ]);
    expect(actions.map((a) => a.type)).toEqual([
      'widget_setState',
      'speech',
      'widget_setState',
      'speech',
    ]);
    expect(visualiseActions(undefined)).toEqual([]);
  });

  test('a host that cannot make videos gets a diagram instead', () => {
    const fallback = applyOutlineFallbacks(visualiseOutline(), true);
    expect(fallback.widgetType).toBe('diagram');
    expect(fallback.description).toContain('the coil turning half a turn at a time');
    expect(
      applyOutlineFallbacks(visualiseOutline(), true, { allowVisualise: true }).widgetType,
    ).toBe('visualise');
  });

  test('the planner hears about visualise only when the host can make it', () => {
    const requirements = { requirement: 'Teach DC motors' } as Parameters<
      typeof buildOutlinePrompt
    >[0];
    expect(buildOutlinePrompt(requirements).system).not.toContain('`visualise`');
    expect(buildOutlinePrompt(requirements, { visualiseEnabled: true }).system).toContain(
      '`visualise`',
    );
  });
});
