/**
 * Storyboard → HyperFrames composition.
 *
 * Emits one self-contained `index.html`: a 1920×1080 root composition with one
 * `.clip` per step and one paused GSAP timeline on `window.__timelines.main`.
 * The same file plays live inside the app (a small bridge answers play / pause /
 * seek messages from the parent window) and can be handed to
 * `hyperframes render` unchanged to make an MP4.
 *
 * Everything the model wrote reaches the page either HTML-escaped or as KaTeX
 * output; graph curves are sampled here into SVG path data. The only script in
 * the page is ours.
 *
 * Motion rules learned the hard way: every element is revealed by exactly one
 * `fromTo` (opacity and blur only, so it never fights a transform), and the
 * only exit is a `to` on the step's body.
 */
import { INTER_FONT_FACE_CSS } from '@/lib/video-export/emit-hyperframes/inter-font';
import { KATEX_MEASUREMENT_CSS } from '@/lib/video-export/emit-hyperframes/katex-assets';

import { VISUALISE_BRIDGE_SOURCE } from './bridge';
import { renderVisualLatex, VISUAL_PALETTE as P } from './latex';
import { parseMathExpr } from './math-expr';
import type { GraphVisual, StepsVisual, Storyboard, StoryStep, VisualColor } from './storyboard';

export const VISUALISE_WIDTH = 1920;
export const VISUALISE_HEIGHT = 1080;

export interface CompiledVisualisation {
  html: string;
  durationSec: number;
  steps: { heading: string; start: number; duration: number }[];
}

const COLOR: Record<VisualColor, string> = {
  chalk: P.chalk,
  teal: P.teal,
  coral: P.coral,
  yellow: P.yellow,
};

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Seconds a student needs to read `text` at a calm pace. */
export function readingSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return words / 2.6 + 0.6;
}

/** Collects element reveals for one step, at times relative to the step start. */
class StepBuilder {
  readonly reveals: { id: string; at: number; pop?: boolean; draw?: boolean }[] = [];
  private seq = 0;
  constructor(readonly prefix: string) {}

  id(): string {
    return `${this.prefix}-e${this.seq++}`;
  }

  reveal(id: string, at: number, opts: { pop?: boolean; draw?: boolean } = {}) {
    this.reveals.push({ id, at, ...opts });
  }
}

function mathBlock(latex: string, className = ''): string {
  return `<div class="fit-box ${className}"><div class="fit">${renderVisualLatex(latex)}</div></div>`;
}

// ── Visual templates. Each returns markup and the time its build finishes. ──

function equationMarkup(lines: string[], emphasis: number | undefined, b: StepBuilder) {
  let t = 0.8;
  const rows = lines.map((line, i) => {
    const id = b.id();
    b.reveal(id, t);
    t += 1.8;
    let frame = '';
    if (emphasis === i) {
      const frameId = b.id();
      frame = `<div class="frame" id="${frameId}"></div>`;
      b.reveal(frameId, 0.8 + lines.length * 1.8);
    }
    return `<div class="row" id="${id}"><div class="hold">${frame}${mathBlock(line)}</div></div>`;
  });
  const end = t + (emphasis !== undefined ? 0.8 : 0);
  return { html: `<div class="column">${rows.join('')}</div>`, end };
}

function transformMarkup(from: string, to: string, note: string | undefined, b: StepBuilder) {
  const fromId = b.id();
  const toId = b.id();
  b.reveal(fromId, 0.8);
  let noteHtml = '';
  if (note) {
    const noteId = b.id();
    b.reveal(noteId, 2.2);
    noteHtml = `<div class="note" id="${noteId}">&#8595; ${esc(note)}</div>`;
  }
  return {
    html: `<div class="column"><div class="swap"><div class="layer" id="${fromId}">${mathBlock(from)}</div><div class="layer" id="${toId}">${mathBlock(to)}</div></div>${noteHtml}</div>`,
    end: 4.6,
    swap: { fromId, toId, at: 3.4 },
  };
}

function niceStep(span: number): number {
  const raw = span / 10;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
}

/** Sample a curve into SVG path data, breaking at gaps and asymptotes. */
export function curvePath(
  fn: (x: number) => number,
  [x0, x1]: [number, number],
  [y0, y1]: [number, number],
  px: (x: number) => number,
  py: (y: number) => number,
): string {
  const n = 600;
  const span = y1 - y0;
  const lo = y0 - span;
  const hi = y1 + span;
  let d = '';
  let pen = false;
  let prev: number | undefined;
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const y = fn(x);
    const finite = Number.isFinite(y);
    const jump = finite && prev !== undefined && Math.abs(y - prev) > span * 1.5;
    if (!finite || jump) pen = false;
    if (finite) {
      const clamped = Math.max(lo, Math.min(hi, y));
      d += `${pen ? 'L' : 'M'}${round(px(x))} ${round(py(clamped))}`;
      pen = true;
    }
    prev = finite ? y : undefined;
  }
  return d;
}

/**
 * Where to label curve `index`: the on-screen point that sits furthest from
 * the other curves and from labels already placed. Pixel coordinates.
 */
export function labelSpot(
  fns: ((x: number) => number)[],
  index: number,
  [x0, x1]: [number, number],
  [y0, y1]: [number, number],
  px: (x: number) => number,
  py: (y: number) => number,
  placed: { x: number; y: number }[],
): { x: number; y: number } | undefined {
  const span = y1 - y0;
  let best: { x: number; y: number; score: number } | undefined;
  for (let k = 3; k <= 18; k++) {
    const x = x0 + ((x1 - x0) * k) / 20;
    const y = fns[index](x);
    if (!Number.isFinite(y) || y < y0 + span * 0.08 || y > y1 - span * 0.08) continue;
    const sx = px(x);
    const sy = py(y);
    let score = 320;
    fns.forEach((other, j) => {
      if (j === index) return;
      const oy = other(x);
      if (Number.isFinite(oy)) score = Math.min(score, Math.abs(py(oy) - sy));
    });
    for (const p of placed) {
      if (Math.abs(p.x - sx) < 260 && Math.abs(p.y - sy) < 110) score -= 400;
    }
    if (!best || score > best.score) best = { x: sx, y: sy, score };
  }
  return best && { x: best.x, y: best.y };
}

function graphMarkup(g: GraphVisual, b: StepBuilder) {
  const W = 1680;
  const H = 600;
  const [x0, x1] = g.xRange;
  const [y0, y1] = g.yRange;
  const px = (x: number) => ((x - x0) / (x1 - x0)) * W;
  const py = (y: number) => H - ((y - y0) / (y1 - y0)) * H;

  const axisId = b.id();
  b.reveal(axisId, 0.6);
  const axis: string[] = [];
  const ax = x0 <= 0 && x1 >= 0 ? px(0) : 0;
  const ay = y0 <= 0 && y1 >= 0 ? py(0) : H;
  axis.push(`<line x1="0" y1="${round(ay)}" x2="${W}" y2="${round(ay)}"/>`);
  axis.push(`<line x1="${round(ax)}" y1="0" x2="${round(ax)}" y2="${H}"/>`);
  const sx = niceStep(x1 - x0);
  for (let x = Math.ceil(x0 / sx) * sx; x <= x1; x += sx) {
    if (Math.abs(x) < sx / 2) continue;
    axis.push(
      `<line x1="${round(px(x))}" y1="${round(ay - 10)}" x2="${round(px(x))}" y2="${round(ay + 10)}"/>`,
    );
  }
  const sy = niceStep(y1 - y0);
  for (let y = Math.ceil(y0 / sy) * sy; y <= y1; y += sy) {
    if (Math.abs(y) < sy / 2) continue;
    axis.push(
      `<line x1="${round(ax - 10)}" y1="${round(py(y))}" x2="${round(ax + 10)}" y2="${round(py(y))}"/>`,
    );
  }

  const overlays: string[] = [];
  // Spots taken by labels, as anchors (a label sits up to 110px above its anchor).
  const placed: { x: number; y: number }[] = [];
  const verticals = (g.verticals ?? []).map((v) => {
    const id = b.id();
    b.reveal(id, 0.9);
    if (v.label) {
      placed.push({ x: px(v.x) + 14, y: 114 });
      const labelId = b.id();
      b.reveal(labelId, 1.1);
      overlays.push(
        `<div class="glabel" id="${labelId}" style="left:${round(px(v.x) + 14)}px;top:4px;color:${COLOR[v.color]}">${renderVisualLatex(v.label, false)}</div>`,
      );
    }
    return `<line id="${id}" class="vline" x1="${round(px(v.x))}" y1="0" x2="${round(px(v.x))}" y2="${H}" stroke="${COLOR[v.color]}"/>`;
  });

  let t = 1.2;
  const fns = g.curves.map((curve) => parseMathExpr(curve.expr));
  for (const p of g.points ?? []) if (p.label) placed.push({ x: px(p.x) + 18, y: py(p.y) + 46 });
  const curves = g.curves.map((curve, i) => {
    const d = curvePath(fns[i], g.xRange, g.yRange, px, py);
    const id = b.id();
    b.reveal(id, t, { draw: true });
    const spot = curve.label ? labelSpot(fns, i, g.xRange, g.yRange, px, py, placed) : undefined;
    if (curve.label && spot) {
      placed.push(spot);
      const labelId = b.id();
      b.reveal(labelId, t + 1.3);
      const top = Math.max(-20, Math.min(H - 90, spot.y - 110));
      overlays.push(
        `<div class="glabel" id="${labelId}" style="left:${round(Math.min(W - 240, spot.x + 18))}px;top:${round(top)}px;color:${COLOR[curve.color]}">${renderVisualLatex(curve.label)}</div>`,
      );
    }
    t += 2.1;
    return `<path id="${id}" class="curve" d="${d}" pathLength="1" stroke="${COLOR[curve.color]}"/>`;
  });

  const points = (g.points ?? []).map((p) => {
    const id = b.id();
    b.reveal(id, t);
    if (p.label) {
      const labelId = b.id();
      b.reveal(labelId, t + 0.2);
      overlays.push(
        `<div class="glabel" id="${labelId}" style="left:${round(px(p.x) + 18)}px;top:${round(Math.max(0, py(p.y) - 64))}px;color:${P.yellow}">${renderVisualLatex(p.label, false)}</div>`,
      );
    }
    return `<circle id="${id}" class="dot" cx="${round(px(p.x))}" cy="${round(py(p.y))}" r="11"/>`;
  });
  if (points.length) t += 0.8;

  const clipId = `${b.prefix}-clip`;
  const svg = `<svg class="plot" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs><clipPath id="${clipId}"><rect width="${W}" height="${H}"/></clipPath></defs><g id="${axisId}" class="axes">${axis.join('')}</g>${verticals.join('')}<g clip-path="url(#${clipId})">${curves.join('')}</g>${points.join('')}</svg>`;
  return {
    html: `<div class="graph" style="width:${W}px;height:${H}px">${svg}${overlays.join('')}</div>`,
    end: t,
  };
}

function stepsMarkup(s: StepsVisual, b: StepBuilder) {
  let t = 0.6;
  let lead = '';
  if (s.lead) {
    const id = b.id();
    b.reveal(id, t);
    t += 1.4;
    lead = `<div class="row lead" id="${id}">${mathBlock(s.lead)}</div>`;
  }
  const columns = s.columns.map((column) => {
    const tagId = b.id();
    b.reveal(tagId, t);
    t += 0.8;
    const lines = column.lines.map((line) => {
      const id = b.id();
      b.reveal(id, t);
      t += 1.4;
      return `<div class="sline" id="${id}">${mathBlock(line)}</div>`;
    });
    let answer = '';
    if (column.answer) {
      const id = b.id();
      b.reveal(id, t, { pop: true });
      t += 1.2;
      answer = `<div class="sline"><div class="answer" id="${id}">${mathBlock(column.answer)}</div></div>`;
    }
    return `<div class="scol"><div class="tag" id="${tagId}" style="background:${COLOR[column.color]}">${esc(column.tag)}</div>${lines.join('')}${answer}</div>`;
  });
  return {
    html: `<div class="column">${lead}<div class="scols cols-${s.columns.length}">${columns.join('')}</div></div>`,
    end: t,
  };
}

function resultMarkup(latex: string, caption: string | undefined, b: StepBuilder) {
  const id = b.id();
  b.reveal(id, 0.6, { pop: true });
  let cap = '';
  if (caption) {
    const capId = b.id();
    b.reveal(capId, 1.8);
    cap = `<div class="takeaway" id="${capId}">${esc(caption)}</div>`;
  }
  return {
    html: `<div class="column"><div class="result" id="${id}">${mathBlock(latex)}</div>${cap}</div>`,
    end: caption ? 2.8 : 1.8,
  };
}

function bulletsMarkup(items: string[], b: StepBuilder) {
  let t = 0.6;
  const rows = items.map((item) => {
    const id = b.id();
    b.reveal(id, t);
    t += 1.3;
    return `<li id="${id}"><span class="bullet"></span>${esc(item)}</li>`;
  });
  return { html: `<ul class="bullets">${rows.join('')}</ul>`, end: t };
}

interface BuiltStep {
  html: string;
  duration: number;
  builder: StepBuilder;
  swap?: { fromId: string; toId: string; at: number };
}

function buildStep(step: StoryStep, index: number, total: number, title: string): BuiltStep {
  const b = new StepBuilder(`s${index}`);
  const headingId = b.id();
  b.reveal(headingId, 0.2);
  const captionId = b.id();
  b.reveal(captionId, 0.5);

  const v = step.visual;
  let visual: { html: string; end: number; swap?: BuiltStep['swap'] };
  switch (v.kind) {
    case 'equation':
      visual = equationMarkup(v.lines, v.emphasis, b);
      break;
    case 'transform':
      visual = transformMarkup(v.from, v.to, v.note, b);
      break;
    case 'graph':
      visual = graphMarkup(v, b);
      break;
    case 'steps':
      visual = stepsMarkup(v, b);
      break;
    case 'result':
      visual = resultMarkup(v.latex, v.caption, b);
      break;
    case 'bullets':
      visual = bulletsMarkup(v.items, b);
      break;
  }

  const duration = round(
    Math.min(26, Math.max(6, visual.end + 2.4, readingSeconds(step.narration) + 1.8)),
  );
  const html = `<div class="body" id="s${index}-body">
      <div class="brand">STUDYZI &#183; ${esc(title.toUpperCase())}</div>
      <div class="counter">${index + 1} / ${total}</div>
      <h2 class="heading" id="${headingId}">${esc(step.heading)}</h2>
      <div class="visual">${visual.html}</div>
      <p class="caption" id="${captionId}">${esc(step.narration)}</p>
    </div>`;
  return { html, duration, builder: b, swap: visual.swap };
}

const CSS = `
${INTER_FONT_FACE_CSS}
${KATEX_MEASUREMENT_CSS}
html, body { margin: 0; background: ${P.navy}; overflow: hidden; }
#viewport { position: absolute; left: 0; top: 0; width: ${VISUALISE_WIDTH}px; height: ${VISUALISE_HEIGHT}px; transform-origin: 0 0; }
#root { position: absolute; inset: 0; overflow: hidden; color: ${P.chalk};
  font-family: "OpenMAIC Inter", "Inter", system-ui, sans-serif;
  background-color: ${P.navy};
  background-image:
    linear-gradient(rgba(242,248,250,0.07) 2px, transparent 2px),
    linear-gradient(90deg, rgba(242,248,250,0.07) 2px, transparent 2px),
    linear-gradient(rgba(242,248,250,0.035) 1px, transparent 1px),
    linear-gradient(90deg, rgba(242,248,250,0.035) 1px, transparent 1px);
  background-size: 192px 192px, 192px 192px, 48px 48px, 48px 48px; }
.scene { position: absolute; inset: 0; }
.body { position: absolute; inset: 0; opacity: 0; }
.brand { position: absolute; left: 120px; top: 62px; font-size: 24px; font-weight: 700; letter-spacing: 0.18em; color: ${P.teal}; }
.counter { position: absolute; right: 120px; top: 62px; font-size: 24px; font-weight: 600; color: ${P.muted}; }
.heading { position: absolute; left: 120px; right: 120px; top: 104px; margin: 0; font-size: 60px; font-weight: 800; letter-spacing: -0.01em; line-height: 1.15; }
.visual { position: absolute; left: 120px; right: 120px; top: 230px; height: 620px; display: flex; align-items: center; justify-content: center; }
.caption { position: absolute; left: 160px; right: 160px; bottom: 44px; margin: 0; padding: 18px 30px; border-radius: 18px; background: rgba(2,43,66,0.82); text-align: center; font-size: 38px; font-weight: 500; line-height: 1.35; color: #DCE8EE; }
.column { display: flex; flex-direction: column; align-items: center; gap: 26px; width: 100%; }
.row { position: relative; width: 100%; display: flex; justify-content: center; }
.fit-box { display: flex; justify-content: center; max-width: 100%; }
.fit { font-size: 60px; white-space: nowrap; }
.fit .katex-display { margin: 0; }
.hold { position: relative; display: flex; justify-content: center; max-width: 100%; padding: 8px 28px; }
.frame { position: absolute; inset: 0; border: 5px solid ${P.yellow}; border-radius: 18px; }
.swap { display: grid; width: 100%; }
.swap > .layer { grid-area: 1 / 1; display: flex; justify-content: center; }
.note { font-size: 38px; font-weight: 600; color: ${P.muted}; }
.graph { position: relative; }
.plot { position: absolute; inset: 0; overflow: visible; }
.axes line { stroke: ${P.muted}; stroke-width: 3; }
.vline { stroke-width: 4; stroke-dasharray: 14 12; }
.curve { fill: none; stroke-width: 7; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1; }
.dot { fill: ${P.yellow}; }
.glabel { position: absolute; font-size: 40px; font-weight: 700; white-space: nowrap; padding: 2px 10px; border-radius: 10px; background: rgba(2,43,66,0.78); }
.glabel .katex-display { margin: 0; }
.lead .fit { font-size: 56px; }
.scols { display: grid; gap: 80px; width: 100%; }
.scols.cols-1 { grid-template-columns: 1fr; justify-items: center; }
.scols.cols-2 { grid-template-columns: 1fr 1fr; }
.scol { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; }
.cols-1 .scol { align-items: center; }
.tag { display: inline-block; padding: 6px 26px; border-radius: 16px; color: ${P.navy}; font-size: 40px; font-weight: 800; margin-bottom: 10px; }
.sline { max-width: 100%; }
.sline .fit { font-size: 46px; }
.answer { display: inline-block; padding: 4px 22px; border: 5px solid ${P.yellow}; border-radius: 16px; color: ${P.yellow}; }
.result { padding: 20px 46px; border: 6px solid ${P.yellow}; border-radius: 26px; max-width: 100%; }
.result .fit { font-size: 72px; }
.takeaway { font-size: 52px; font-weight: 800; color: ${P.yellow}; text-align: center; }
.bullets { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 34px; width: 100%; }
.bullets li { display: flex; align-items: center; gap: 28px; font-size: 48px; font-weight: 600; line-height: 1.25; }
.bullet { flex: none; width: 20px; height: 20px; border-radius: 50%; background: ${P.teal}; }
`;

/** Shrinks any formula wider than its box, and fits the stage to the window. */
const LAYOUT_SCRIPT = `
(function () {
  function fitFormulas() {
    document.querySelectorAll('.fit').forEach(function (el) {
      el.style.zoom = '';
      var limit = el.closest('.scol, .visual');
      if (!limit) return;
      var max = limit.clientWidth * (el.closest('.result, .answer, .hold') ? 0.86 : 0.98);
      if (max > 0 && el.scrollWidth > max) el.style.zoom = String(Math.max(0.35, max / el.scrollWidth));
    });
  }
  function fitStage() {
    var s = Math.min(window.innerWidth / ${VISUALISE_WIDTH}, window.innerHeight / ${VISUALISE_HEIGHT});
    var v = document.getElementById('viewport');
    v.style.transform = 'translate(' + (window.innerWidth - ${VISUALISE_WIDTH} * s) / 2 + 'px,' + (window.innerHeight - ${VISUALISE_HEIGHT} * s) / 2 + 'px) scale(' + s + ')';
  }
  fitFormulas();
  fitStage();
  window.addEventListener('resize', fitStage);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitFormulas);
})();
`;

/**
 * Lets the app drive the timeline from outside the sandboxed frame. The
 * HyperFrames renderer runs the page top-level, so none of this runs there.
 */
const BRIDGE_SCRIPT = `
(function () {
  if (window.parent === window) return;
  var tl = window.__timelines.main;
  var source = ${JSON.stringify(VISUALISE_BRIDGE_SOURCE)};
  function post(type) {
    window.parent.postMessage({ source: source, type: type, t: tl.time(), d: tl.duration(), playing: !tl.paused() && tl.progress() < 1 }, '*');
  }
  tl.eventCallback('onUpdate', function () { post('time'); });
  tl.eventCallback('onComplete', function () { post('time'); });
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.source !== source) return;
    if (m.cmd === 'play') { if (tl.progress() >= 1) tl.seek(0); tl.play(); }
    else if (m.cmd === 'pause') tl.pause();
    else if (m.cmd === 'seek') tl.seek(Math.max(0, Math.min(tl.duration(), Number(m.t) || 0)));
    post('time');
  });
  post('ready');
})();
`;

export function compileStoryboard(
  storyboard: Storyboard,
  options: { gsapSrc?: string } = {},
): CompiledVisualisation {
  const gsapSrc = options.gsapSrc ?? '/vendor/gsap.min.js';
  const built = storyboard.steps.map((step, i) =>
    buildStep(step, i, storyboard.steps.length, storyboard.title),
  );

  let cursor = 0;
  const scenes: string[] = [];
  const js: string[] = [];
  const steps: CompiledVisualisation['steps'] = [];
  const S = JSON.stringify;

  built.forEach((step, i) => {
    const start = round(cursor);
    const isLast = i === built.length - 1;
    steps.push({ heading: storyboard.steps[i].heading, start, duration: step.duration });
    scenes.push(
      `<div class="clip scene" id="s${i}" data-start="${start}" data-duration="${step.duration}" data-track-index="1">${step.html}</div>`,
    );

    const body = `#s${i}-body`;
    js.push(`tl.set(${S(body)}, { opacity: 1 }, ${start});`);
    for (const r of step.builder.reveals) {
      const at = round(start + r.at);
      const sel = `#${r.id}`;
      if (r.draw) {
        js.push(
          `tl.fromTo(${S(sel)}, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.6, ease: "power2.inOut" }, ${at});`,
        );
      } else if (r.pop) {
        js.push(
          `tl.fromTo(${S(sel)}, { opacity: 0, scale: 0.85 }, { opacity: 1, scale: 1, duration: 0.6, ease: "back.out(1.6)" }, ${at});`,
        );
      } else {
        js.push(
          `tl.fromTo(${S(sel)}, { opacity: 0, filter: "blur(8px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.6, ease: "expo.out" }, ${at});`,
        );
      }
    }
    if (step.swap) {
      const at = round(start + step.swap.at);
      js.push(
        `tl.to(${S(`#${step.swap.fromId}`)}, { opacity: 0, duration: 0.35, ease: "power2.inOut" }, ${at});`,
      );
      js.push(
        `tl.fromTo(${S(`#${step.swap.toId}`)}, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: "power2.inOut" }, ${round(at + 0.15)});`,
      );
    }
    if (!isLast) {
      js.push(
        `tl.to(${S(body)}, { opacity: 0, duration: 0.3, ease: "power3.in" }, ${round(start + step.duration - 0.3)});`,
      );
    }
    cursor += step.duration;
  });

  const durationSec = round(cursor);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${VISUALISE_WIDTH}, height=${VISUALISE_HEIGHT}">
<title>${esc(storyboard.title)}</title>
<style>${CSS}</style>
<script src="${esc(gsapSrc)}"></script>
</head>
<body>
<div id="viewport">
  <div id="root" data-composition-id="main" data-start="0" data-duration="${durationSec}" data-width="${VISUALISE_WIDTH}" data-height="${VISUALISE_HEIGHT}">
    ${scenes.join('\n    ')}
  </div>
</div>
<script>${LAYOUT_SCRIPT}</script>
<script>
window.__timelines = window.__timelines || {};
(function () {
  var tl = gsap.timeline({ paused: true });
  tl.set(".body", { opacity: 0 }, 0);
  ${js.join('\n  ')}
  tl.set({}, {}, ${durationSec});
  window.__timelines.main = tl;
})();
</script>
<script>${BRIDGE_SCRIPT}</script>
</body>
</html>
`;
  return { html, durationSec, steps };
}
