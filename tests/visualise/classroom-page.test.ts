import { describe, expect, it } from 'vitest';

import { VISUALISE_PLAYBACK } from '@/lib/visualise/bridge';
import { CLASSROOM_PLAYER_JS, classroomPage } from '@/lib/visualise/video/classroom-page';
import { CLASSROOM_ASSETS, LOCAL_ASSETS } from '@/lib/visualise/video/page';

const PAGE = [
  '<!doctype html><html><head>',
  `<link rel="stylesheet" href="${LOCAL_ASSETS.katexCss}" />`,
  `<script src="${LOCAL_ASSETS.katexJs}"></script>`,
  `<script src="${LOCAL_ASSETS.gsapJs}"></script>`,
  '</head><body><div id="root" data-composition-id="main"></div>',
  '<script>window.__timelines = { main: tl };</script>',
  '</body></html>',
].join('\n');

describe('the classroom copy of a Visualise page', () => {
  it("loads its libraries from the app's own copies", () => {
    const page = classroomPage(PAGE);
    for (const key of Object.keys(LOCAL_ASSETS) as (keyof typeof LOCAL_ASSETS)[]) {
      expect(page).toContain(`"${CLASSROOM_ASSETS[key]}"`);
      expect(page).not.toContain(`"${LOCAL_ASSETS[key]}"`);
    }
  });

  it('adds the player once, after the page builds its timeline', () => {
    const page = classroomPage(PAGE);
    expect(page.split(CLASSROOM_PLAYER_JS).length).toBe(2);
    expect(page.indexOf(CLASSROOM_PLAYER_JS)).toBeGreaterThan(
      page.indexOf('window.__timelines = { main: tl }'),
    );
    expect(page.trimEnd().endsWith('</body></html>')).toBe(true);
  });

  it('plays a step on the scene action, follows the lecture, and stays out of a top-level render', () => {
    expect(CLASSROOM_PLAYER_JS).toContain('if (window.parent === window) return;');
    expect(CLASSROOM_PLAYER_JS).toContain("'SET_WIDGET_STATE'");
    expect(CLASSROOM_PLAYER_JS).toContain(JSON.stringify(VISUALISE_PLAYBACK));
    expect(CLASSROOM_PLAYER_JS).toContain('event.source !== window.parent');
    // The player is plain script: it must parse as it is written into the page.
    expect(() => new Function(CLASSROOM_PLAYER_JS)).not.toThrow();
  });
});
