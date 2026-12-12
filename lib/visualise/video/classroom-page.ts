/**
 * A Visualise page as the classroom plays it. The generator checks the page
 * with its libraries beside it (LOCAL_ASSETS); the classroom serves them from
 * the app (CLASSROOM_ASSETS), and adds a small player:
 *
 * - each spoken step arrives as the scene's `widget_setState` action, posted as
 *   `{ type: 'SET_WIDGET_STATE', state: { visualise: { start, end } } }`; the
 *   page plays that stretch of its timeline and holds its last frame, so the
 *   drawing moves while the teacher says the line;
 * - `{ type: 'VISUALISE_PLAYBACK', mode }` follows the lecture's pause and play;
 * - the 1920x1080 canvas is scaled to fit the frame, phone or screen.
 *
 * The player runs only inside a frame: rendered or checked top-level, the page
 * is exactly what HyperFrames saw.
 */
import { VISUALISE_PLAYBACK } from '../bridge';
import { CLASSROOM_ASSETS, LOCAL_ASSETS } from './page';

export const CLASSROOM_PLAYER_JS = String.raw`
(function () {
  if (window.parent === window) return;
  var W = 1920, H = 1080;
  function fit() {
    var k = Math.min(window.innerWidth / W, window.innerHeight / H) || 1;
    var root = document.documentElement.style, body = document.body.style;
    root.overflow = 'hidden';
    root.background = getComputedStyle(document.body).backgroundColor;
    body.margin = '0';
    body.width = W + 'px';
    body.height = H + 'px';
    body.transformOrigin = '0 0';
    body.transform = 'translate(' + (window.innerWidth - W * k) / 2 + 'px,' + (window.innerHeight - H * k) / 2 + 'px) scale(' + k + ')';
  }
  window.addEventListener('resize', fit);
  fit();

  var stopAt = null, held = false, waiting = null, hooked = false;
  function timeline() { return window.__timelines && window.__timelines.main; }
  function hook(tl) {
    if (hooked) return;
    hooked = true;
    tl.eventCallback('onUpdate', function () {
      if (stopAt !== null && tl.time() >= stopAt) { tl.pause(); tl.seek(stopAt); }
    });
  }
  function playStretch(start, end) {
    var tl = timeline();
    if (!tl) { waiting = [start, end]; return; }
    hook(tl);
    stopAt = Math.min(end, tl.duration());
    tl.seek(Math.max(0, start));
    if (held) tl.pause(); else tl.play();
  }
  var ready = setInterval(function () {
    var tl = timeline();
    if (!tl) return;
    clearInterval(ready);
    hook(tl);
    if (waiting) { playStretch(waiting[0], waiting[1]); waiting = null; }
  }, 50);

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data.type !== 'string') return;
    if (data.type === 'SET_WIDGET_STATE') {
      var step = data.state && data.state.visualise;
      if (step && typeof step.start === 'number' && typeof step.end === 'number') playStretch(step.start, step.end);
    } else if (data.type === ${JSON.stringify(VISUALISE_PLAYBACK)}) {
      held = data.mode !== 'playing';
      var tl = timeline();
      if (!tl) return;
      if (held) tl.pause();
      else if (stopAt !== null && tl.time() < stopAt) tl.play();
    }
  });
})();
`;

/** The checked page, served from the app's own copies of its libraries, with the player added. */
export function classroomPage(html: string): string {
  let page = html;
  for (const key of Object.keys(LOCAL_ASSETS) as (keyof typeof LOCAL_ASSETS)[]) {
    page = page.split(`"${LOCAL_ASSETS[key]}"`).join(`"${CLASSROOM_ASSETS[key]}"`);
  }
  const player = `<script>${CLASSROOM_PLAYER_JS}</script>\n`;
  const end = page.lastIndexOf('</body>');
  return end === -1 ? page + player : page.slice(0, end) + player + page.slice(end);
}
