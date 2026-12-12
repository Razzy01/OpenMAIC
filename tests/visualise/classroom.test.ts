import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  createClassroomVisualise,
  isVisualiseConfigured,
  videoRequestFor,
} from '@/lib/visualise/video/classroom';
import type { VideoChecker } from '@/lib/visualise/video/generate';
import type { SceneOutline } from '@/lib/types/generation';

const outline = {
  id: 'o1',
  type: 'interactive',
  title: 'DC motors',
  description: 'How the coil keeps turning.',
  keyPoints: ['Force on a wire', 'The commutator'],
  order: 1,
  widgetType: 'visualise',
  widgetOutline: {
    concept: 'How a DC motor keeps turning',
    picture: 'the coil turning between two magnets',
  },
} as SceneOutline;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Visualise in the classroom', () => {
  it('is on only with the switch and a render service', () => {
    vi.stubEnv('OPENMAIC_VISUALISE_ENABLED', 'true');
    vi.stubEnv('RENDER_SERVICE_URL', '');
    expect(isVisualiseConfigured()).toBe(false);
    vi.stubEnv('RENDER_SERVICE_URL', 'http://render-service:9000');
    expect(isVisualiseConfigured()).toBe(true);
    vi.stubEnv('OPENMAIC_VISUALISE_ENABLED', '');
    expect(isVisualiseConfigured()).toBe(false);
  });

  it('asks for the concept the outline names, with what the student should see', () => {
    const request = videoRequestFor(outline, 'en');
    expect(request.topic).toBe('How a DC motor keeps turning');
    expect(request.language).toBe('en');
    expect(request.context).toContain(
      'What the student should see: the coil turning between two magnets',
    );
    expect(request.context).toContain('Key points: Force on a wire; The commutator');
    expect(videoRequestFor({ ...outline, widgetOutline: {} } as SceneOutline).topic).toBe(
      'DC motors',
    );
  });

  it('gives back nothing, rather than failing the classroom, when the video cannot be made', async () => {
    const checker: VideoChecker = {
      assets: { katexCss: 'a', katexJs: 'b', gsap: 'c' } as unknown as VideoChecker['assets'],
      check: async () => [],
    } as unknown as VideoChecker;
    const warn = vi.fn();
    const make = createClassroomVisualise({
      callModel: async () => 'not a script',
      checker,
      log: { info: () => {}, warn },
    });
    await expect(make!(outline)).resolves.toBeNull();
    expect(warn.mock.calls.at(-1)?.[0]).toMatch(/Visualise "DC motors" failed/);
  });
});
