/**
 * The Studyzi page skeleton a Visualise video is drawn into. The skeleton owns
 * everything the model must not get wrong: the 1920x1080 canvas, the header,
 * scene changes, maths typesetting and fitting, and the paused GSAP timeline
 * HyperFrames seeks. The model writes only each scene's css, html and js, and
 * animates with the ready-made moves defined here.
 */
import { EXPR_JS, GRAPH_JS } from './graph';
import { WORK_JS, WORK_SETUP_JS, workCss } from './work';
import type { TimedScript } from './script';

export const PALETTE = {
  ground: '#FBF8F1',
  ink: '#022B42',
  /** Shapes only: too light for text on the ground. */
  teal: '#12B8A1',
  tealText: '#0A7466',
  /** Text-safe focus colour. */
  coral: '#D93A17',
  coralFill: '#EE4623',
  yellow: '#F5D65B',
  soft: '#E3EEF2',
  dim: '#5B6B75',
} as const;

export interface SceneParts {
  css: string;
  html: string;
  js: string;
}

/**
 * Where the page loads KaTeX and GSAP from. Never a CDN: the classroom serves
 * them from its own vendor folder, the checker copies them next to the page.
 */
export interface PageAssets {
  katexCss: string;
  katexJs: string;
  gsapJs: string;
}

/** The deployment-hosted copies (see scripts/sync-interactive-assets.mjs). */
export const CLASSROOM_ASSETS: PageAssets = {
  katexCss: '/vendor/interactive/katex@0.16.38/dist/katex.min.css',
  katexJs: '/vendor/interactive/katex@0.16.38/dist/katex.min.js',
  gsapJs: '/vendor/gsap.min.js',
};

/** The names the model's js may use; anything else is ours. */
export const SCENE_PARAMS = ['S', 'T0', 'T1', 'appear', 'draw', 'travel', 'dim', 'focus', 'hide', 'camera', 'graph', 'write', 'transform', 'strike', 'mark', 'trace'];

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n: number) => Math.round(n * 10) / 10;

export function buildPage(
  timed: TimedScript,
  drawn: SceneParts[],
  options: { topic: string; language?: string; assets: PageAssets },
): string {
  const { assets } = options;
  const css = drawn.map((parts) => parts.css).join('\n');
  const headings = timed.scenes
    .map((s) => `<h1 class="scene-title" id="title-${s.n}">${escapeHtml(s.title)}</h1>`)
    .join('\n');
  const sections = timed.scenes
    .map((s, i) => `<section class="scene" id="scene-${s.n}">\n${drawn[i].html}\n</section>`)
    .join('\n');
  // Each scene's js runs in its own function and block, so its names can't
  // clash with the skeleton's or another scene's.
  const sceneJs = timed.scenes
    .map(
      (s, i) => `  // scene ${s.n}
  (function (${SCENE_PARAMS.join(', ')}) {
  {
${drawn[i].js}
  }
  })(${JSON.stringify(s.steps.map((step) => step.start))}, ${s.start}, ${s.end}, ${SCENE_PARAMS.slice(3).join(', ')});`,
    )
    .join('\n');
  // Scene changes: the fade-in is the scene's first appearance; the fade-out is a
  // plain to() so it can't overwrite the hidden start state (GSAP immediateRender).
  const sceneSwitches = timed.scenes
    .map((s, i) => {
      const last = i === timed.scenes.length - 1;
      return [
        i === 0 ? '' : `  appear('#scene-${s.n}, #title-${s.n}', ${r1(s.start + 0.2)}, 'fade');`,
        last
          ? ''
          : `  tl.to('#scene-${s.n}, #title-${s.n}', { opacity: 0, duration: 0.5, ease: 'power3.in' }, ${r1(s.end - 0.5)});`,
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');

  return `<!doctype html>
<html lang="${escapeHtml(options.language ?? 'en')}">
<head>
<meta charset="utf-8" />
<link rel="stylesheet" href="${escapeHtml(assets.katexCss)}" />
<script src="${escapeHtml(assets.katexJs)}"></script>
<script src="${escapeHtml(assets.gsapJs)}"></script>
<style>
  html, body { margin: 0; background: ${PALETTE.ground}; }
  #root { position: relative; width: 1920px; height: 1080px; overflow: hidden; background: ${PALETTE.ground}; }
  #stage { position: absolute; inset: 0; font-family: "Inter", sans-serif; color: ${PALETTE.ink}; }
  .scene { position: absolute; inset: 0; z-index: 1; }
  /* The header always paints above the drawing: a scene can't cover it. */
  .topic { position: absolute; z-index: 10; left: 100px; top: 48px; margin: 0; font: 700 28px "Inter", sans-serif; color: ${PALETTE.tealText}; }
  .scene-title { position: absolute; z-index: 10; left: 100px; top: 92px; margin: 0; font: 700 52px "Inter", sans-serif; color: ${PALETTE.ink}; }
  .katex { color: inherit; white-space: nowrap; }
  [data-tex] { white-space: nowrap; font-size: 56px; }
${workCss(PALETTE.coral)}
${css}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${timed.total}" data-width="1920" data-height="1080">
  <div id="stage">
<p class="topic" id="topic">${escapeHtml(options.topic)}</p>
${headings}
${sections}
  </div>
</div>
<script>
  window.__timelines = window.__timelines || {};
  const tl = gsap.timeline({ paused: true });
  const COLORS = ${JSON.stringify(PALETTE)};
  // Worked maths: tags, notes, work boxes and the moves that write lines.
${WORK_JS}
  // Maths: HTML output only (no hidden MathML copy for the layout audit to trip on).
${WORK_SETUP_JS}

  // Ready-made moves: every first appearance is a fromTo (hidden before t);
  // every later change is a to(), so nothing overwrites a hidden start state.
  const FROM = { fade: { opacity: 0 }, rise: { opacity: 0, y: 24 }, pop: { opacity: 0, scale: 0.85, transformOrigin: '50% 50%' } };
  const TO = { fade: { opacity: 1 }, rise: { opacity: 1, y: 0 }, pop: { opacity: 1, scale: 1 } };
  function appear(sel, t, how) {
    how = FROM[how] ? how : 'fade';
    tl.fromTo(sel, FROM[how], Object.assign({ duration: 0.6, ease: 'expo.out' }, TO[how]), t);
  }
  function draw(sel, t, dur) {
    document.querySelectorAll(sel).forEach(function (el) {
      const len = typeof el.getTotalLength === 'function' ? Math.ceil(el.getTotalLength()) + 2 : 2000;
      tl.fromTo(el, { strokeDasharray: len, strokeDashoffset: len, opacity: 1 },
        { strokeDashoffset: 0, duration: dur || 0.8, ease: 'power2.inOut' }, t);
    });
  }
  function travel(sel, points, t, dur) {
    const step = (dur || 2) / Math.max(1, points.length);
    tl.to(sel, { keyframes: points.map(function (p) { return { attr: { cx: p[0], cy: p[1] }, duration: step }; }), ease: 'power1.inOut' }, t);
  }
  function dim(sel, t) { tl.to(sel, { opacity: 0.5, duration: 0.4, ease: 'power2.out' }, t); }
  function focus(sel, t) { tl.to(sel, { opacity: 1, duration: 0.4, ease: 'power2.out' }, t); }
  function hide(sel, t) { tl.to(sel, { opacity: 0, duration: 0.4, ease: 'power3.in' }, t); }
  function camera(sel, t, to) {
    tl.to(sel, Object.assign({ duration: 1.2, ease: 'power2.inOut', transformOrigin: '0 0' }, to), t);
  }

  // Graphs: the model describes them, this code plots every point.
${EXPR_JS}
${GRAPH_JS}

  function build() {
    // Maths is readable on a phone (never under 48px unless it must shrink to
    // fit), and a wide equation shrinks to the width it was given (data-maxw)
    // or to the right edge of the safe area. Measured once, before any tween.
    document.querySelectorAll('[data-tex]').forEach(function (el) {
      if ((parseFloat(getComputedStyle(el).fontSize) || 0) < 48) el.style.fontSize = '56px';
      const box = el.getBoundingClientRect();
      const root = document.getElementById('root').getBoundingClientRect();
      // A line's note wraps under it when there is no room beside it.
      const work = el.closest('.work');
      const room = Number(el.getAttribute('data-maxw')) ||
        (work ? work.clientWidth - 30 : 1820 - (box.left - root.left));
      // .katex is inline: its scrollWidth is 0, so measure its box.
      const inner = el.querySelector('.katex') || el;
      const width = inner.getBoundingClientRect().width;
      if (width > room && room > 50) {
        const size = parseFloat(getComputedStyle(el).fontSize) || 56;
        el.style.fontSize = Math.max(32, Math.floor(size * room / width)) + 'px';
      }
    });
${sceneSwitches}
${sceneJs}
    tl.set({}, {}, ${timed.total});
    window.__timelines["main"] = tl;
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(build); else build();
</script>
</body>
</html>
`;
}
