/**
 * The Studyzi page skeleton a Visualise video is drawn into. The skeleton owns
 * everything the model must not get wrong: the 1920x1080 canvas, the header,
 * scene changes, maths typesetting and fitting, and the paused GSAP timeline
 * HyperFrames seeks. The model writes only each scene's css, html and js, and
 * animates with the ready-made moves defined here.
 */
import { EXPR_JS, GRAPH_JS } from './graph';
import { LAYOUT_JS } from './layout';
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

/**
 * The board, for worked maths: a dark navy board like a lecture hall's, where
 * colour carries meaning (teal and yellow for the two things being followed,
 * coral for what vanishes, cancels or is found).
 */
export const BOARD_PALETTE = {
  ground: '#022B42',
  ink: '#F3F6F8',
  teal: '#12B8A1',
  tealText: '#12B8A1',
  coral: '#EE4623',
  coralFill: '#EE4623',
  yellow: '#F5D65B',
  soft: 'rgba(255,255,255,0.06)',
  dim: '#9FB6C6',
  glow: 'rgba(238,70,35,0.55)',
} as const;

/** paper: diagrams drawn by the model; board: worked maths laid out by us (board.ts). */
export type PageTheme = 'paper' | 'board';

const BOARD_CSS = `
  #root.board { background: radial-gradient(1300px 850px at 50% 42%, #063a57, ${BOARD_PALETTE.ground} 72%); }
  #root.board #stage { font-family: "KaTeX_Main", "Times New Roman", serif; color: ${BOARD_PALETTE.ink}; }
  #root.board .scene-title { left: 110px; top: 64px; font: 400 30px "KaTeX_Main", serif; letter-spacing: 0.14em; text-transform: uppercase; color: ${BOARD_PALETTE.teal}; }
  .bd-pin { position: absolute; left: 100px; right: 100px; top: 140px; text-align: center; font-size: 50px; white-space: nowrap; }
  .bd-pin-left { left: 110px; right: auto; top: 130px; text-align: left; font-size: 46px; }
  .bd-rows { position: absolute; left: 100px; right: 100px; top: 270px; height: 610px; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 36px; }
  .bd-rows-full { top: 170px; height: 710px; }
  .bd-row { font-size: 60px; white-space: nowrap; padding: 4px 18px; border-radius: 12px; }
  .bd-graph { position: absolute; left: 560px; top: 150px; width: 1260px; height: 760px; }
  .cap { position: absolute; left: 160px; right: 160px; top: 926px; margin: 0; text-align: center; font-size: 44px; line-height: 1.25; color: #DFE8EE; }
  .cap b { font-weight: 400; color: ${BOARD_PALETTE.yellow}; }
  .cap .ctex { font-size: 44px; }
`;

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

/**
 * Copies beside the page, in its own folder: how a check runs it, both with the
 * CLI here (cli-checker) and on the render service (service-checker).
 */
export const LOCAL_ASSETS: PageAssets = {
  katexCss: 'assets/katex/katex.min.css',
  katexJs: 'assets/katex/katex.min.js',
  gsapJs: 'assets/gsap.min.js',
};

/** The deployment-hosted copies (see scripts/sync-interactive-assets.mjs). */
export const CLASSROOM_ASSETS: PageAssets = {
  katexCss: '/vendor/interactive/katex@0.16.38/dist/katex.min.css',
  katexJs: '/vendor/interactive/katex@0.16.38/dist/katex.min.js',
  gsapJs: '/vendor/gsap.min.js',
};

/** The names the model's js may use; anything else is ours. */
export const SCENE_PARAMS = [
  'S',
  'T0',
  'T1',
  'appear',
  'draw',
  'travel',
  'dim',
  'focus',
  'hide',
  'camera',
  'graph',
  'write',
  'transform',
  'strike',
  'mark',
  'trace',
  'pulse',
  'turn',
  'flow',
];

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The label audit, for check builds only (never in a rendered video). HyperFrames'
 * own layout check compares boxes; it can't see a label lying across a thin line,
 * the commonest flaw in a drawn diagram. At each time given, it seeks the timeline,
 * finds every visible label in the scene on screen, and warns (console.warn, which
 * \`hyperframes check\` reports) when a label sits on a stroke or on another label.
 */
export const LABEL_AUDIT_JS = String.raw`
function labelAudit(points) {
  var root = document.getElementById('root').getBoundingClientRect();
  var k = 1920 / (root.width || 1920);
  function cx(v) { return Math.round((v - root.left) * k); }
  function cy(v) { return Math.round((v - root.top) * k); }
  function seen(el, section) {
    var o = 1;
    for (var e = el; e && e !== section.parentNode; e = e.parentNode) {
      if (e.nodeType !== 1) continue;
      var s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden') return 0;
      o *= parseFloat(s.opacity);
    }
    return o;
  }
  function owner(el, section) {
    for (var e = el; e && e !== section; e = e.parentNode) if (e.id) return e.id;
    return '';
  }
  function words(t) { t = t.replace(/\s+/g, ' ').trim(); return t.length > 40 ? t.slice(0, 40) + '…' : t; }
  function shrink(b) {
    var dy = b.height * 0.12, dx = Math.min(2, b.width * 0.05);
    return { left: b.left + dx, right: b.right - dx, top: b.top + dy, bottom: b.bottom - dy };
  }
  var told = {};
  points.forEach(function (p) {
    tl.seek(p.t, false);
    var section = document.getElementById('scene-' + p.n);
    if (!section) return;
    var labels = [];
    section.querySelectorAll('text').forEach(function (el) {
      if (el.closest('[data-graph]') || !el.textContent.trim() || seen(el, section) < 0.15) return;
      labels.push({ id: owner(el, section), text: words(el.textContent), box: el.getBoundingClientRect() });
    });
    section.querySelectorAll('[data-tex]').forEach(function (el) {
      if (el.closest('[data-graph]') || seen(el, section) < 0.15) return;
      var inner = el.querySelector('.katex') || el;
      labels.push({ id: owner(el, section), text: words(el.getAttribute('data-tex')), box: inner.getBoundingClientRect() });
    });
    var walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    var done = new Map();
    for (var node = walker.nextNode(); node; node = walker.nextNode()) {
      var el = node.parentNode;
      if (!node.textContent.trim() || el.closest('svg') || el.closest('[data-tex]') || el.closest('[data-graph]')) continue;
      if (seen(el, section) < 0.15) continue;
      var range = document.createRange();
      range.selectNodeContents(node);
      var b = range.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      var prev = done.get(el);
      if (prev) {
        // One box round all the label's lines, with its size (shrink reads it).
        var l = Math.min(prev.box.left, b.left), r = Math.max(prev.box.right, b.right);
        var t = Math.min(prev.box.top, b.top), bt = Math.max(prev.box.bottom, b.bottom);
        prev.box = { left: l, right: r, top: t, bottom: bt, width: r - l, height: bt - t };
        prev.text = words(prev.text + ' ' + node.textContent);
      } else {
        var item = { id: owner(el, section), text: words(node.textContent), box: b };
        done.set(el, item);
        labels.push(item);
      }
    }
    var strokes = [];
    section.querySelectorAll('line, path, polyline, polygon, rect, circle, ellipse').forEach(function (el) {
      if (el.closest('[data-graph]') || el.closest('[data-flow]') || el.closest('defs') || el.closest('marker') || el.closest('clipPath')) return;
      var s = getComputedStyle(el);
      if (!s.stroke || s.stroke === 'none' || !(parseFloat(s.strokeWidth) > 0) || seen(el, section) < 0.15) return;
      if (typeof el.getTotalLength !== 'function' || !el.getScreenCTM()) return;
      strokes.push(el);
    });
    var warned = 0;
    function warn(key, message) {
      if (told[key] || warned >= 8) return;
      told[key] = 1;
      warned++;
      console.warn('label_overlap at ' + p.t + 's: ' + message);
    }
    // Flowing dots must run along something drawn (a wire, a vessel, a stem),
    // never through empty space beside it.
    section.querySelectorAll('[data-flow]').forEach(function (host) {
      var dot = host.querySelector('circle');
      if (!dot || seen(dot, section) < 0.15 || !host.getScreenCTM()) return;
      var pts;
      try { pts = JSON.parse(host.getAttribute('data-flow')); } catch (e) { return; }
      if (!pts || pts.length < 2) return;
      var svg = host.ownerSVGElement || host, hctm = host.getScreenCTM();
      var samples = 0, off = 0, ox = 0, oy = 0;
      for (var i = 1; i < pts.length; i++) {
        var ax = pts[i - 1][0], ay = pts[i - 1][1], bx = pts[i][0], by = pts[i][1];
        var n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 14));
        for (var j = 0; j < n; j++) {
          var sp = svg.createSVGPoint();
          sp.x = ax + (bx - ax) * j / n; sp.y = ay + (by - ay) * j / n;
          sp = sp.matrixTransform(hctm);
          samples++;
          var near = strokes.some(function (el) {
            if (typeof el.isPointInStroke !== 'function') return false;
            var inv = el.getScreenCTM().inverse();
            return [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]].some(function (d) {
              var q = svg.createSVGPoint();
              q.x = sp.x + d[0]; q.y = sp.y + d[1];
              return el.isPointInStroke(q.matrixTransform(inv));
            });
          });
          if (!near) { if (!off) { ox = sp.x; oy = sp.y; } off++; }
        }
      }
      if (samples && off / samples > 0.2) {
        var flowId = host.id ? '#' + host.id : 'a flow';
        if (told['flow|' + flowId] || warned >= 8) return;
        told['flow|' + flowId] = 1;
        warned++;
        console.warn('flow_off_path at ' + p.t + 's: the dots of ' + flowId + ' run where nothing is drawn for ' + Math.round(100 * off / samples) + '% of their path, first around x ' + cx(ox) + ', y ' + cy(oy) + '. Give flow() the points of the wire or vessel it follows, exactly on that line.');
      }
    });
    labels.forEach(function (a, i) {
      var box = shrink(a.box);
      if (box.right <= box.left || box.bottom <= box.top) return;
      var name = '"' + a.text + '"' + (a.id ? ' (#' + a.id + ')' : '');
      strokes.forEach(function (el) {
        var len = el.getTotalLength(), ctm = el.getScreenCTM(), svg = el.ownerSVGElement;
        if (!len || !svg) return;
        var step = Math.max(3, len / 400), hits = 0, hx = 0, hy = 0;
        for (var d = 0; d <= len; d += step) {
          var q = el.getPointAtLength(d), pt = svg.createSVGPoint();
          pt.x = q.x; pt.y = q.y;
          pt = pt.matrixTransform(ctm);
          if (pt.x > box.left && pt.x < box.right && pt.y > box.top && pt.y < box.bottom) { hits++; hx = pt.x; hy = pt.y; }
        }
        if (!hits) return;
        var lineId = owner(el, section);
        var what = lineId && lineId !== a.id ? 'the ' + el.tagName + ' #' + lineId : 'a ' + el.tagName + ' line';
        warn(a.text + '|' + (lineId || el.tagName), 'the label ' + name + ' lies across ' + what + ' around x ' + cx(hx) + ', y ' + cy(hy) + '. Move the label into clear space next to its part (a short leader line can point to it), or move the line.');
      });
      labels.slice(i + 1).forEach(function (b) {
        var other = shrink(b.box);
        var w = Math.min(box.right, other.right) - Math.max(box.left, other.left);
        var h = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
        if (w <= 0 || h <= 0) return;
        var least = Math.min((box.right - box.left) * (box.bottom - box.top), (other.right - other.left) * (other.bottom - other.top));
        if (w * h < 0.15 * least) return;
        warn(a.text + '|' + b.text, 'the labels ' + name + ' and "' + b.text + '"' + (b.id ? ' (#' + b.id + ')' : '') + ' overlap around x ' + cx(Math.max(box.left, other.left)) + ', y ' + cy(Math.max(box.top, other.top)) + '. Move one into clear space.');
      });
    });
  });
  tl.seek(0, false);
}
`;

export function buildPage(
  timed: TimedScript,
  drawn: SceneParts[],
  options: {
    topic: string;
    language?: string;
    assets: PageAssets;
    theme?: PageTheme;
    /** Check builds only: run the label audit at these moments (the end of each step). */
    audit?: { t: number; n: number }[];
  },
): string {
  const { assets } = options;
  const board = options.theme === 'board';
  const colors = board ? BOARD_PALETTE : PALETTE;
  // Diagrams get the layout pass at the end of every step (as the check looks).
  const layoutPoints = board
    ? []
    : timed.scenes.flatMap((scene) =>
        scene.steps.map((step) => ({
          t: Math.round(Math.max(step.start + 0.2, step.end - 0.4) * 10) / 10,
          n: scene.n,
        })),
      );
  const css = drawn.map((parts) => parts.css).join('\n');
  const headings = timed.scenes
    .map(
      (s) =>
        `<h1 class="scene-title" id="title-${s.n}">${board ? `${s.n} · ` : ''}${escapeHtml(s.title)}</h1>`,
    )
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
        // On the board the scene drifts very slowly closer, so a still frame never looks frozen.
        board
          ? `  tl.fromTo('#scene-${s.n}', { scale: 1 }, { scale: 1.025, duration: ${r1(s.end - s.start)}, ease: 'none', transformOrigin: '50% 45%', immediateRender: false }, ${s.start});`
          : '',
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
${board ? BOARD_CSS : ''}
${css}
</style>
</head>
<body>
<div id="root"${board ? ' class="board"' : ''} data-composition-id="main" data-start="0" data-duration="${timed.total}" data-width="1920" data-height="1080">
  <div id="stage">
${board ? '' : `<p class="topic" id="topic">${escapeHtml(options.topic)}</p>`}
${headings}
${sections}
  </div>
</div>
<script>
  window.__timelines = window.__timelines || {};
  const tl = gsap.timeline({ paused: true });
  const COLORS = ${JSON.stringify(colors)};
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
  // A part turns about a point given in SVG coordinates (a coil on its axle, a
  // lever on its pivot). Positive degrees turn clockwise as seen; turns in a row
  // add up. 'steady' keeps an even speed, for a part that keeps spinning.
  function turn(sel, t, dur, by, about, how) {
    var c = about || [960, 540];
    tl.to(sel, { rotation: '+=' + by, svgOrigin: c[0] + ' ' + c[1], duration: dur || 2,
      ease: how === 'steady' ? 'none' : 'power1.inOut' }, t);
  }
  // A stream of dots moving along a path for dur seconds: current round a
  // circuit, blood along a vessel, water up a stem. A path whose last point is
  // its first is a loop. The dots are made here, inside the empty <g> sel.
  function flow(sel, points, t, dur, color) {
    var host = document.querySelector(sel);
    if (!host || !points || points.length < 2) return;
    // The path is kept on the group so the check can see where the dots run.
    host.setAttribute('data-flow', JSON.stringify(points));
    var cum = [0];
    for (var i = 1; i < points.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    }
    var total = cum[cum.length - 1];
    if (!total) return;
    var speed = 150, loop = total / speed;
    var count = Math.max(3, Math.min(40, Math.round(total / 70)));
    var fill = COLORS[color] || color || COLORS.coral;
    function at(s) {
      var j = 1;
      while (j < cum.length - 1 && cum[j] < s) j++;
      var u = (s - cum[j - 1]) / ((cum[j] - cum[j - 1]) || 1);
      return [points[j - 1][0] + (points[j][0] - points[j - 1][0]) * u, points[j - 1][1] + (points[j][1] - points[j - 1][1]) * u];
    }
    var repeat = Math.max(0, Math.ceil(dur / loop) - 1);
    for (var k = 0; k < count; k++) {
      var s0 = total * k / count, p0 = at(s0), frames = [], last = s0;
      // From this dot's start to the end of the path, back to the start (a jump
      // on an open path), then on to where it began: one loop.
      for (var v = 1; v < points.length; v++) {
        if (cum[v] <= s0) continue;
        frames.push({ attr: { cx: points[v][0], cy: points[v][1] }, duration: (cum[v] - last) / speed, ease: 'none' });
        last = cum[v];
      }
      frames.push({ attr: { cx: points[0][0], cy: points[0][1] }, duration: 0, ease: 'none' });
      last = 0;
      for (var w = 1; w < points.length && cum[w] < s0; w++) {
        frames.push({ attr: { cx: points[w][0], cy: points[w][1] }, duration: (cum[w] - last) / speed, ease: 'none' });
        last = cum[w];
      }
      frames.push({ attr: { cx: p0[0], cy: p0[1] }, duration: Math.max(0.001, (s0 - last) / speed), ease: 'none' });
      var dot = document.createElementNS(host.namespaceURI, 'circle');
      dot.setAttribute('r', '7');
      dot.setAttribute('cx', p0[0]);
      dot.setAttribute('cy', p0[1]);
      dot.setAttribute('fill', fill);
      dot.setAttribute('stroke', COLORS.ground);
      dot.setAttribute('stroke-width', '2');
      host.appendChild(dot);
      tl.fromTo(dot, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'power1.out' }, t);
      tl.to(dot, { keyframes: frames, repeat: repeat }, t);
      tl.to(dot, { opacity: 0, duration: 0.4, ease: 'power1.in' }, t + dur - 0.4);
    }
  }

  // Graphs: the model describes them, this code plots every point.
${EXPR_JS}
${GRAPH_JS}

  function build() {
    // Maths is readable on a phone (never under 48px unless it must shrink to
    // fit), and a wide equation shrinks to the width it was given (data-maxw)
    // or to the right edge of the safe area. Measured once, before any tween.
    document.querySelectorAll('[data-tex]').forEach(function (el) {
      // Caption maths matches the caption's text size.
      if (el.closest('.cap')) return;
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
    // Board rows that don't fit their height together shrink together.
    document.querySelectorAll('.bd-rows').forEach(function (box) {
      var rows = Array.prototype.slice.call(box.children);
      var gap = parseFloat(getComputedStyle(box).rowGap) || 0;
      var need = rows.reduce(function (sum, row) { return sum + row.offsetHeight; }, 0) + gap * Math.max(0, rows.length - 1);
      if (need <= box.clientHeight) return;
      var k = (box.clientHeight - gap * Math.max(0, rows.length - 1)) / (need - gap * Math.max(0, rows.length - 1));
      rows.forEach(function (row) {
        row.style.fontSize = Math.max(34, Math.floor((parseFloat(getComputedStyle(row).fontSize) || 60) * k)) + 'px';
      });
    });
${board ? '' : '    layoutFit();'}
${sceneSwitches}
${sceneJs}
    tl.set({}, {}, ${timed.total});
${layoutPoints.length ? `    layoutComposePass(${JSON.stringify(layoutPoints)});\n    layoutLabelsPass(${JSON.stringify(layoutPoints)});` : ''}
    window.__timelines["main"] = tl;
${options.audit?.length ? `    labelAudit(${JSON.stringify(options.audit)});` : ''}
  }
${board ? '' : LAYOUT_JS}
${options.audit?.length ? LABEL_AUDIT_JS : ''}
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(build); else build();
</script>
</body>
</html>
`;
}
