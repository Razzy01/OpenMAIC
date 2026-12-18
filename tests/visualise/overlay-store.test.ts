import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  overlayVideoFrom,
  rememberSlideVideo,
  slideVideo,
  useVisualiseOverlay,
} from '@/lib/visualise/overlay-store';

function memoryStorage(limit = Infinity) {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > limit) throw new Error('QuotaExceededError');
      data.set(key, value);
    },
    removeItem: (key: string) => void data.delete(key),
  };
}

describe('Visualise video over the classroom', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('reads the steps a video scene carries', () => {
    const video = overlayVideoFrom('Motors', {
      html: '<html></html>',
      widgetConfig: {
        steps: [
          { n: 1, say: 'The coil sits in a field.', start: 0, end: 4.5 },
          { n: 2, say: '  Current flows.  ' },
          { n: 3, say: '' },
          { n: 4, say: 'Backwards times are ignored.', start: 5, end: 3 },
        ],
      },
    });
    expect(video).toEqual({
      title: 'Motors',
      html: '<html></html>',
      steps: [
        { say: 'The coil sits in a field.', start: 0, end: 4.5 },
        { say: 'Current flows.' },
        { say: 'Backwards times are ignored.' },
      ],
    });
    expect(overlayVideoFrom('Nothing', { widgetConfig: {} })).toBeNull();
  });

  it('remembers a slide’s video in this browser, per classroom and slide', () => {
    const video = { title: 'T', html: '<p>v</p>', steps: [{ say: 'Hi' }] };
    rememberSlideVideo('stage-1', 'scene-1', video);
    expect(slideVideo('stage-1', 'scene-1')).toEqual(video);
    expect(slideVideo('stage-1', 'scene-2')).toBeNull();
    expect(slideVideo('stage-2', 'scene-1')).toBeNull();
  });

  it('keeps fewer videos rather than none when the browser is full', () => {
    vi.stubGlobal('localStorage', memoryStorage(900));
    const html = 'x'.repeat(300);
    for (let i = 0; i < 5; i++) {
      rememberSlideVideo('stage-1', `scene-${i}`, { title: `V${i}`, html, steps: [] });
    }
    // The newest is always kept.
    expect(slideVideo('stage-1', 'scene-4')?.title).toBe('V4');
    expect(slideVideo('stage-1', 'scene-0')).toBeNull();
  });

  it('opens and closes, starting over each time it opens', () => {
    const video = { title: 'T', html: '<p>v</p>', steps: [] };
    const before = useVisualiseOverlay.getState().run;
    useVisualiseOverlay.getState().open(video);
    expect(useVisualiseOverlay.getState().video).toBe(video);
    useVisualiseOverlay.getState().open(video);
    expect(useVisualiseOverlay.getState().run).toBe(before + 2);
    useVisualiseOverlay.getState().close();
    expect(useVisualiseOverlay.getState().video).toBeNull();
  });
});
