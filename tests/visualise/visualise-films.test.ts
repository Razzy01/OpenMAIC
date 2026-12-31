import { describe, expect, it } from 'vitest';

import { filmRecordFrom } from '@/components/visualise/use-visualise-films';
import type { SceneJob } from '@/lib/visualise/video/scene-jobs';

function job(scene?: SceneJob['scene']): SceneJob {
  return {
    id: 'job-1',
    stageId: 'studyzi-visualise-page',
    anchorSceneId: 'topic-1',
    topic: 'osmosis',
    status: 'ready',
    startedAt: 1,
    ...(scene ? { scene } : {}),
  };
}

describe('a finished Visualise page video, as My videos keeps it', () => {
  it('keeps the page, the spoken steps and the parts of the video', () => {
    const record = filmRecordFrom(
      job({
        title: 'How osmosis works',
        content: {
          type: 'interactive',
          url: '',
          html: '<html>video</html>',
          widgetType: 'visualise',
          widgetConfig: {
            type: 'visualise',
            duration: 42,
            scenes: [
              { n: 1, title: 'Water moves', start: 0, end: 20 },
              { n: 2, title: 'Equal at last', start: 20, end: 42 },
            ],
            steps: [
              { n: 1, scene: 1, say: 'Water moves across.', start: 0, end: 20 },
              { n: 2, scene: 2, say: 'Until both sides match.', start: 20, end: 42 },
            ],
          },
        },
        actions: [],
      }),
      'osmosis',
    );
    expect(record).toEqual({
      topic: 'osmosis',
      title: 'How osmosis works',
      durationSec: 42,
      steps: [
        { heading: 'Water moves', start: 0, duration: 20 },
        { heading: 'Equal at last', start: 20, duration: 22 },
      ],
      film: {
        html: '<html>video</html>',
        steps: [
          { say: 'Water moves across.', start: 0, end: 20 },
          { say: 'Until both sides match.', start: 20, end: 42 },
        ],
      },
    });
  });

  it('keeps nothing from a job without a video', () => {
    expect(filmRecordFrom(job(), 'osmosis')).toBeNull();
  });
});
