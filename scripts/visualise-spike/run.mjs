#!/usr/bin/env node
/**
 * Visualise spike, round 2: can a configured model write a HyperFrames
 * explainer that HyperFrames' own `check` accepts and that looks good?
 *
 *   node --env-file=.env.local scripts/visualise-spike/run.mjs [topic-slug ...]
 *
 * 1. Script: the model plans 2-3 scenes of 2-4 steps (what is said, what appears).
 *    We time each step from its words: the voice is the clock.
 * 2. Draw: one model call per scene, written into our HyperFrames skeleton. The
 *    skeleton owns the canvas, header, scene changes and maths typesetting.
 * 3. Check: `hyperframes check --json`; each scene gets back only its own
 *    problems, with the text of the elements involved (up to 3 rounds).
 * 4. Look (SPIKE_VISION=1, image models only): snapshots of each scene go back
 *    to the model for one review round.
 * 5. Snapshots at the end of every step.
 *
 * Any OpenAI-compatible endpoint: SPIKE_BASE_URL, SPIKE_MODEL, SPIKE_API_KEY
 * (defaults: DeepSeek, deepseek-chat, DEEPSEEK_API_KEY). The key is never printed.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import vm from 'node:vm';

const run = promisify(execFile);

const BASE = process.env.SPIKE_BASE_URL ?? 'https://api.deepseek.com';
const MODEL = process.env.SPIKE_MODEL ?? 'deepseek-chat';
const KEY = process.env.SPIKE_API_KEY ?? process.env.DEEPSEEK_API_KEY;
const VISION = process.env.SPIKE_VISION === '1';
const OUT = path.resolve(process.env.SPIKE_OUT ?? 'spike-out');
const MAX_ROUNDS = 3;

const TOPICS = {
  photosynthesis: {
    title: 'Photosynthesis: the light-dependent reaction',
    request:
      'A-level biology. Explain the light-dependent reaction of photosynthesis on the thylakoid membrane: light hits photosystem II, an electron is excited and passes along the electron transport chain to photosystem I, water is split (photolysis) to replace it, protons build up in the thylakoid space and flow through ATP synthase to make ATP, and NADP is reduced at the end. Start from where it happens in the chloroplast.',
  },
  'partial-fractions': {
    title: 'Partial fractions',
    request:
      'A-level maths. Split (5x + 1) / ((x - 1)(x + 2)) into partial fractions. Show the identity A/(x - 1) + B/(x + 2), multiply out, use x = 1 to find A = 2 and x = -2 to find B = 3, and end on the answer 2/(x - 1) + 3/(x + 2).',
  },
};

const usage = { calls: 0, input: 0, output: 0 };

async function chat(system, user, maxTokens = 8000) {
  if (!KEY) throw new Error('No API key in the environment (SPIKE_API_KEY or DEEPSEEK_API_KEY)');
  const res = await fetch(`${BASE.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.4,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Model HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  usage.calls++;
  usage.input += data.usage?.prompt_tokens ?? 0;
  usage.output += data.usage?.completion_tokens ?? 0;
  return data.choices[0].message.content ?? '';
}

// ── 1. The script ───────────────────────────────────────────────────────────

const SCRIPT_SYSTEM = `You are a patient tutor planning a short animated explainer (at most 90 seconds) that helps one student understand ONE concept from their lecture.

The film has 2 or 3 SCENES. Each scene is one picture that grows: it starts from the simplest true picture and every step adds or changes one part, which appears when you name it. A new scene starts a fresh picture: usually a zoom into the part that matters next, or the next stage of the process. Never a list of bullet points.

Reply with ONE JSON object, no prose, no code fence:
{ "title": string,
  "idea": string,                 // the one thing the student must understand, one sentence
  "kind": "diagram" | "maths",    // maths = the picture is equations written line by line (plus a graph if useful)
  "scenes": [                     // 2 or 3 scenes
    { "title": string,            // 2-6 words, shown as the heading while the scene plays
      "picture": string,          // the picture this scene starts from and how it is laid out, concretely
      "steps": [                  // 2 to 4 steps per scene, 6 to 10 steps in the whole film
        { "say": string,          // spoken aloud: plain words, no symbols or LaTeX, 12 to 24 words
          "show": string } ] } ]  // what appears or changes at this step: shapes, labels, arrows, equations
}
Every fact must be correct for the syllabus level. The very last step states the idea in one sentence.`;

function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('no JSON object in the reply');
  return JSON.parse(text.slice(start, end + 1));
}

const words = (text) => text.trim().split(/\s+/).length;
const speakingSeconds = (text) => words(text) / 2.3 + 0.8;
const r1 = (n) => Math.round(n * 10) / 10;

function scriptProblems(script) {
  const problems = [];
  const scenes = script.scenes ?? [];
  if (scenes.length < 2 || scenes.length > 3) problems.push('there must be 2 or 3 scenes');
  const steps = scenes.flatMap((s) => s.steps ?? []);
  if (steps.length < 6 || steps.length > 10)
    problems.push(`there are ${steps.length} steps; use 6 to 10`);
  scenes.forEach((s, i) => {
    if (!s.steps || s.steps.length < 2 || s.steps.length > 4)
      problems.push(`scene ${i + 1} must have 2 to 4 steps`);
  });
  steps.forEach((st, i) => {
    if (/[\\^_{}$]/.test(st.say))
      problems.push(`step ${i + 1} "say" has symbols; write them as words`);
    if (words(st.say) > 28)
      problems.push(`step ${i + 1} "say" is ${words(st.say)} words; at most 24`);
  });
  if (!['diagram', 'maths'].includes(script.kind))
    problems.push('"kind" must be "diagram" or "maths"');
  return problems;
}

/** Absolute timings: scenes and steps, with a short breath at each scene change. */
function timeScript(script) {
  let t = 0.6;
  let n = 0;
  const scenes = script.scenes.map((scene, si) => {
    if (si > 0) t += 0.8;
    const start = r1(si === 0 ? 0 : t - 0.8);
    const steps = scene.steps.map((step) => {
      const duration = speakingSeconds(step.say) + 1.2;
      const timed = { n: ++n, ...step, start: r1(t), end: r1(t + duration) };
      t += duration;
      return timed;
    });
    return { n: si + 1, ...scene, start, steps };
  });
  scenes.forEach((s, i) => (s.end = i + 1 < scenes.length ? scenes[i + 1].start : r1(t + 1.5)));
  return { scenes, total: Math.ceil(t + 1.5) };
}

// ── 2. Drawing a scene ──────────────────────────────────────────────────────

const PALETTE = {
  ground: '#FBF8F1',
  ink: '#022B42',
  teal: '#12B8A1', // shapes only: too light for text on the ground
  tealText: '#0A7466',
  coral: '#D93A17', // text-safe coral for the focus
  coralFill: '#EE4623',
  yellow: '#F5D65B',
  soft: '#E3EEF2',
  dim: '#5B6B75',
};

const DRAW_SYSTEM = `You draw ONE scene of an animated explainer for HyperFrames, which renders an HTML page to video by seeking a paused GSAP timeline frame by frame. You write three parts that we drop into our page skeleton.

THE SCENE BOX: your scene is a <section> we already made, 1920 x 1080, absolutely positioned. Our skeleton draws the heading in the top-left (y 40..170) and fades scenes in and out; you draw nothing above y 190. Keep all your content inside x 100..1820, y 200..1000. Use the space: the main drawing should fill at least half of the box, not sit small in a corner.

IDS: every id and class you create starts with the scene prefix we give you (for example s2-membrane), so scenes never clash.

THE LOOK (Studyzi): ground ${PALETTE.ground}; ink ${PALETTE.ink} for text and outlines; teal ${PALETTE.teal} as the subject's main fill (never for text; teal text uses ${PALETTE.tealText}); focus colour ${PALETTE.coral} for the ONE thing in focus at each step (text or arrow; ${PALETTE.coralFill} for filled shapes); yellow ${PALETTE.yellow} for light or highlights; soft ${PALETTE.soft} for regions. Text that has passed out of focus turns ${PALETTE.dim}. Font "Inter" 400/700. Labels 30-34px; nothing under 28px. Lines 3-4px. No glow, gradients, shadows, emoji, legends, bullet lists or cards in a row.

DRAWING: draw the subject with inline SVG (one <svg width="1920" height="1080" viewBox="0 0 1920 1080" style="position:absolute;inset:0">) plus absolutely positioned HTML text if you prefer. Shapes must read as what they are. Every part gets its label right next to it, with a short leader line if needed, and the label appears with its part.
LAYOUT: before writing, plan a grid. Give each label its own free spot; no two labels within 40px of each other; no label crossing a shape's outline or another line. A scene has at most 8 labels. When a step adds something where an old label sits, dim or remove the old label first.
MATHS: every equation or expression is an element with data-tex="LaTeX" and NO text inside (for example <div id="s1-eq1" data-tex="\\frac{5x+1}{(x-1)(x+2)}"></div>); we typeset it with KaTeX before the timeline is built. Never write fractions or powers as plain text. Equations 56-64px, one per line, each new line under the previous one with at least 24px between lines; the key line in focus colour. Signs (+, -, =) belong inside the LaTeX; never draw them as shapes. A box around an equation fits it snugly (about 24px padding), never a big empty box. Crosses or marks never cover words.
CODE: your js runs inside our function; don't redeclare S, T0, T1 or the move names.

MOTION: you animate ONLY with these ready-made moves (they are built correctly for frame-by-frame seeking). \`S\` holds the absolute start times of this scene's steps (S[0] is its first step); T0/T1 are when the scene is on screen. Every time you pass is absolute seconds, e.g. S[1] + 0.3.
- appear(sel, t, how)        the element's FIRST appearance; it is hidden before t. how = "fade" | "rise" | "pop" (default "fade"). Call it at most once per element.
- draw(sel, t, dur)          an SVG line/path/polyline/rect/circle outline draws itself in (dur 0.6-1.0). Counts as its first appearance; don't also appear() it.
- travel(sel, points, t, dur) an SVG <circle> moves through [[cx, cy], ...] (absolute SVG coordinates), dur 1.5-3. The circle must have been made visible earlier (appear) or be visible from T0.
- dim(sel, t)                 an element already shown fades back to half strength (its focus has passed).
- focus(sel, t)               brings a dimmed element back to full strength.
- hide(sel, t)                removes an element already shown (to make room).
- camera(sel, t, {scale, x, y}) moves/zooms a wrapper <g> or <div> holding the drawing (1.2 s). Use it for "zoom into the part that matters".
Elements not passed to appear()/draw() are visible for the whole scene: that is the opening picture.
Rules: each step's new part arrives in the first 1.5 s of its step, then everything holds still. One main move per step. Do not write any other animation code: no gsap, no tl, no loops, no Math.random, Date, timers, fetch or requestAnimationFrame. Do not put CSS transforms on elements you camera(). No external images or fonts.
FREE SPACE: before you place the final answer or any new block, make sure the space is empty at that time; if not, hide() what is there first or put the new block elsewhere. Equations that might be wide: give the element a data-maxw="pixels" (the width it may use); we shrink it to fit.

Do not write the narration on screen.

Reply with exactly three fenced blocks in this order and nothing else:
\`\`\`css
\`\`\`
\`\`\`html
\`\`\`
\`\`\`js
\`\`\``;

function sceneBrief(script, timed, scene) {
  const others = timed.scenes
    .filter((s) => s.n !== scene.n)
    .map((s) => `  Scene ${s.n} "${s.title}": ${s.picture}`)
    .join('\n');
  const steps = scene.steps
    .map(
      (s, i) =>
        `Step ${s.n}  S[${i}] = ${s.start}s (until ${s.end}s)\n  says: ${s.say}\n  shows: ${s.show}`,
    )
    .join('\n');
  return `Film: ${script.title}. The one idea: ${script.idea}. Kind: ${script.kind}.
The other scenes, for context only (do not draw them):
${others}

DRAW SCENE ${scene.n}: "${scene.title}". Id prefix: s${scene.n}-
On screen from T0 = ${scene.start}s to T1 = ${scene.end}s.
Picture: ${scene.picture}
${steps}

Write the three blocks.`;
}

function blocks(reply) {
  const get = (lang) => {
    const m = reply.match(new RegExp('```' + lang + '\\s*\\n([\\s\\S]*?)```'));
    if (!m) throw new Error(`no \`\`\`${lang} block in the reply`);
    return m[1];
  };
  return { css: get('css'), html: get('html'), js: get('js') };
}

/** A syntax error in a scene's js, with the line it is on, or ''. */
function syntaxProblem(js) {
  try {
    new vm.Script(
      `(function (S, T0, T1, appear, draw, travel, dim, focus, hide, camera) {\n{\n${js}\n}\n})`,
    );
    return '';
  } catch (error) {
    const line = Number((error.stack || '').match(/:(\d+)\n/)?.[1]) - 2;
    const text = line > 0 ? js.split('\n')[line - 1] : '';
    return `your js has a syntax error: ${error.message}${text ? ` (line ${line}: ${text.trim().slice(0, 120)})` : ''}`;
  }
}

/** Problems we can see without a browser. */
function staticProblems(script, scene, parts) {
  const problems = [];
  const syntax = syntaxProblem(parts.js);
  if (syntax) problems.push(syntax);
  const prefix = `s${scene.n}-`;
  const ids = [...parts.html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const foreign = ids.filter((id) => !id.startsWith(prefix));
  if (foreign.length)
    problems.push(`ids must start with ${prefix}: ${foreign.slice(0, 6).join(', ')}`);
  if (script.kind === 'maths' && !/data-tex=/.test(parts.html)) {
    problems.push(
      'this is a maths scene: write every equation as an element with data-tex="LaTeX" and no text inside',
    );
  }
  const plainFraction = parts.html.match(/>[^<]*\b\d*[a-z]?\s*\)?\s*\/\s*\(?[a-z0-9]/i);
  if (script.kind === 'maths' && plainFraction) {
    problems.push(
      `a fraction is written as plain text ("${plainFraction[0].slice(1, 40)}"); use data-tex`,
    );
  }
  if (
    /repeat\s*:\s*-1|Math\.random|Date\.now|setTimeout|setInterval|requestAnimationFrame/.test(
      parts.js,
    )
  ) {
    problems.push(
      'the animation uses something forbidden (repeat:-1, Math.random, Date, timers or requestAnimationFrame)',
    );
  }
  if (/\b(gsap|tl)\s*\./.test(parts.js)) {
    problems.push(
      'use only the ready-made moves (appear, draw, travel, dim, focus, hide, camera); no gsap or tl calls',
    );
  }
  const firsts = [...parts.js.matchAll(/\b(?:appear|draw)\(\s*(['"`])([^'"`]+)\1/g)].map(
    (m) => m[2],
  );
  const twice = [...new Set(firsts.filter((s, i) => firsts.indexOf(s) !== i))];
  if (twice.length)
    problems.push(
      `appear()/draw() is called more than once for: ${twice.join(', ')}; an element appears only once (use focus/dim after that)`,
    );
  return problems;
}

function page(timed, drawn, topicTitle) {
  const css = drawn.map((d) => d.css).join('\n');
  const sections = timed.scenes
    .map((s, i) => `<section class="scene" id="scene-${s.n}">\n${drawn[i].html}\n</section>`)
    .join('\n');
  const headings = timed.scenes
    .map((s) => `<h1 class="scene-title" id="title-${s.n}">${s.title.replace(/</g, '&lt;')}</h1>`)
    .join('\n');
  const sceneJs = timed.scenes
    .map(
      (s, i) => `  // scene ${s.n}
  (function (S, T0, T1, appear, draw, travel, dim, focus, hide, camera) {
  { // the scene's own block: its names can't clash with ours
${drawn[i].js}
  }
  })(${JSON.stringify(s.steps.map((st) => st.start))}, ${s.start}, ${s.end}, appear, draw, travel, dim, focus, hide, camera);`,
    )
    .join('\n');
  // Scene changes: the fade-in is the scene's first appearance; the fade-out is a
  // plain to() so it can't overwrite the hidden start state (immediateRender trap).
  const sceneSwitches = timed.scenes
    .map((s, i) => {
      const last = i === timed.scenes.length - 1;
      return [
        i === 0 ? '' : `  appear('#scene-${s.n}, #title-${s.n}', ${r1(s.start + 0.2)}, 'fade');`,
        last
          ? ''
          : `  tl.to('#scene-${s.n}, #title-${s.n}', { opacity: 0, duration: 0.5, ease: 'power3.in' }, ${r1(s.end - 0.5)});`,
      ].join('\n');
    })
    .join('\n');
  const total = timed.total;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
<script src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
<style>
  html, body { margin: 0; background: ${PALETTE.ground}; }
  #root { position: relative; width: 1920px; height: 1080px; overflow: hidden; background: ${PALETTE.ground}; }
  #stage { position: absolute; inset: 0; font-family: "Inter", sans-serif; color: ${PALETTE.ink}; }
  .scene { position: absolute; inset: 0; }
  .topic { position: absolute; left: 100px; top: 48px; margin: 0; font: 700 28px "Inter", sans-serif; color: ${PALETTE.tealText}; }
  .scene-title { position: absolute; left: 100px; top: 92px; margin: 0; font: 700 52px "Inter", sans-serif; color: ${PALETTE.ink}; }
  .katex { color: inherit; white-space: nowrap; }
  [data-tex] { white-space: nowrap; font-size: 56px; }
${css}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="1920" data-height="1080">
  <div id="stage">
<p class="topic" id="topic">${topicTitle.replace(/</g, '&lt;')}</p>
${headings}
${sections}
  </div>
</div>
<script>
  window.__timelines = window.__timelines || {};
  // Maths: HTML output only (no hidden MathML copy for the layout audit to trip on).
  document.querySelectorAll('[data-tex]').forEach(function (el) {
    katex.render(el.getAttribute('data-tex'), el, { throwOnError: false, displayMode: false, output: 'html' });
  });
  const tl = gsap.timeline({ paused: true });

  // ── Ready-made moves: every first appearance is a fromTo (hidden before t);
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

  function build() {
    // Wide equations shrink to the width they were given (data-maxw) or to the
    // right edge of the safe area. Measured once, before any tween.
    document.querySelectorAll('[data-tex]').forEach(function (el) {
      // Readable on a phone: maths is never set below 48px unless it must shrink to fit.
      if ((parseFloat(getComputedStyle(el).fontSize) || 0) < 48) el.style.fontSize = '56px';
      const box = el.getBoundingClientRect();
      const root = document.getElementById('root').getBoundingClientRect();
      const room = Number(el.getAttribute('data-maxw')) || (1820 - (box.left - root.left));
      const inner = el.querySelector('.katex') || el;
      const width = inner.scrollWidth;
      if (width > room && room > 50) {
        const size = parseFloat(getComputedStyle(el).fontSize) || 56;
        el.style.fontSize = Math.max(28, Math.floor(size * room / width)) + 'px';
      }
    });
${sceneSwitches}
${sceneJs}
    tl.set({}, {}, ${total});
    window.__timelines["main"] = tl;
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(build); else build();
</script>
</body>
</html>
`;
}

// ── 3. Check ────────────────────────────────────────────────────────────────

function parseFindings(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return [{ severity: 'error', code: 'unparsed', message: raw.slice(0, 1500) }];
  }
  const list = [];
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === 'object') {
      const message = v.message ?? v.msg;
      if (typeof message === 'string' && (v.code || v.rule || v.severity || v.level)) {
        list.push({
          ...v,
          severity: String(v.severity ?? v.level ?? 'error').toLowerCase(),
          code: v.code ?? v.rule ?? '',
          message,
        });
        return;
      }
      Object.values(v).forEach(walk);
    }
  };
  walk(data);
  return list;
}

async function check(dir, round) {
  let raw;
  try {
    ({ stdout: raw } = await run('npx', ['--yes', 'hyperframes', 'check', '--json'], {
      cwd: dir,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 300_000,
    }));
  } catch (error) {
    raw = String(error.stdout || error.message);
  }
  await fs.writeFile(path.join(dir, `check-${round}.json`), raw);
  return parseFindings(raw);
}

function elementText(html, id) {
  const m = html.match(new RegExp(`id="${id}"[^>]*>([^<]{0,60})`));
  const tex = html.match(new RegExp(`id="${id}"[^>]*data-tex="([^"]{0,60})`));
  return (m?.[1] || tex?.[1] || '').trim();
}

/** The findings that belong to one scene, written so the model can act on them. */
function sceneFindings(findings, scene, parts) {
  const prefix = `#s${scene.n}-`;
  const mine = findings.filter((f) => {
    if (f.severity === 'info') return false;
    const text = JSON.stringify(f);
    if (text.includes(prefix)) return true;
    const t = Number(f.time ?? f.at);
    return !text.match(/#s\d-/) && Number.isFinite(t) && t >= scene.start && t < scene.end;
  });
  const lines = mine.map((f) => {
    const ids = [
      ...new Set((JSON.stringify(f).match(/#s\d-[\w-]+/g) ?? []).map((s) => s.slice(1))),
    ];
    const named = ids.map(
      (id) => `${id}${elementText(parts.html, id) ? ` ("${elementText(parts.html, id)}")` : ''}`,
    );
    const when = f.time ?? f.at;
    const hint = f.fixHint ?? f.fix;
    const fix = typeof hint === 'string' ? ` Fix: ${hint}` : '';
    return `- [${f.severity}] ${f.code}: ${f.message}${named.length ? ` Elements: ${named.join(' and ')}.` : ''}${when != null ? ` At ${when}s.` : ''}${fix}`;
  });
  return [...new Set(lines)];
}

const FIX_HINTS = `How to fix:
- content_overlap: move one of the two labels to free space (keep it next to its part, with a leader line), or dim/remove the label from an earlier step before the new one arrives. Never shrink text below 28px.
- canvas_overflow / container_overflow: pull the element inside x 100..1820, y 200..1000.
- contrast: use ink ${PALETTE.ink}, teal text ${PALETTE.tealText} or focus ${PALETTE.coral} for text; never teal ${PALETTE.teal} or yellow for text.
- line_unread / dead_stretch: give text more time on screen, or add one small move in the long still stretch.`;

// ── 4. Look (image models) ──────────────────────────────────────────────────

async function snapshot(dir, times, out) {
  await run(
    'npx',
    [
      '--yes',
      'hyperframes',
      'snapshot',
      '--at',
      times.join(','),
      '--no-end',
      '--describe',
      'false',
      '-o',
      out,
    ],
    {
      cwd: dir,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 300_000,
    },
  );
  return (await fs.readdir(path.join(dir, out))).filter((f) => f.endsWith('.png')).sort();
}

async function lookAndFix(dir, script, timed, scene, parts) {
  const times = scene.steps.map((s) => Math.max(s.start + 0.2, s.end - 0.4).toFixed(1));
  const files = await snapshot(dir, times, `look-${scene.n}`);
  const images = await Promise.all(
    files.map(async (f) => ({
      type: 'image_url',
      image_url: {
        url: `data:image/png;base64,${(await fs.readFile(path.join(dir, `look-${scene.n}`, f))).toString('base64')}`,
      },
    })),
  );
  if (!KEY) return parts;
  const res = await fetch(`${BASE.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.3,
      max_tokens: 8000,
      messages: [
        { role: 'system', content: DRAW_SYSTEM },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `${sceneBrief(script, timed, scene)}\n\nYour current blocks:\n\`\`\`css\n${parts.css}\`\`\`\n\`\`\`html\n${parts.html}\`\`\`\n\`\`\`js\n${parts.js}\`\`\`\n\nThe images are this scene at the end of each step, in order. Look at them as a strict art director: overlapping or crowded labels, text over lines, things off the edge, a drawing too small, something that does not read as what it is. Fix every problem you see and reply with the three corrected blocks.`,
            },
            ...images,
          ],
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Vision HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  usage.calls++;
  usage.input += data.usage?.prompt_tokens ?? 0;
  usage.output += data.usage?.completion_tokens ?? 0;
  return blocks(data.choices[0].message.content ?? '');
}

// ── The run ─────────────────────────────────────────────────────────────────

async function makeTopic(slug) {
  const topic = TOPICS[slug];
  const dir = path.join(OUT, slug);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const log = [];
  const t0 = Date.now();

  // 1. Script, with its own small repair loop.
  let script;
  let prompt = `Topic: ${topic.title}\n${topic.request}\nReply with the JSON only.`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const reply = await chat(SCRIPT_SYSTEM, prompt, 3000);
    try {
      script = extractJson(reply);
      const problems = scriptProblems(script);
      if (!problems.length) break;
      log.push(`script attempt ${attempt}: ${problems.join('; ')}`);
      prompt = `Topic: ${topic.title}\n${topic.request}\n\nYour previous plan:\n${reply}\n\nProblems:\n${problems.map((p) => `- ${p}`).join('\n')}\nReply with the corrected JSON only.`;
    } catch (error) {
      log.push(`script attempt ${attempt}: ${error.message}`);
    }
  }
  const timed = timeScript(script);
  await fs.writeFile(path.join(dir, 'script.json'), JSON.stringify({ ...script, timed }, null, 2));
  log.push(
    `script: ${timed.scenes.length} scenes, ${timed.scenes.reduce((n, s) => n + s.steps.length, 0)} steps, ${timed.total}s, kind ${script.kind}`,
  );

  // 2. Draw every scene (in parallel), with static checks.
  async function draw(scene, extra = '') {
    let user = sceneBrief(script, timed, scene) + extra;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const reply = await chat(DRAW_SYSTEM, user);
      try {
        const parts = blocks(reply);
        const problems = staticProblems(script, scene, parts);
        if (!problems.length || attempt === 3) return parts;
        user = `${sceneBrief(script, timed, scene)}\n\nYour previous blocks:\n${reply}\n\nProblems:\n${problems.map((p) => `- ${p}`).join('\n')}\nReply with the three corrected blocks.`;
      } catch (error) {
        user = `${sceneBrief(script, timed, scene)}\n\nYour previous reply could not be used: ${error.message}. Reply with exactly the three fenced blocks.`;
      }
    }
    throw new Error(`scene ${scene.n} could not be drawn`);
  }
  const drawn = await Promise.all(timed.scenes.map((s) => draw(s)));

  // 3. Check, and send each scene only its own problems.
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    await fs.writeFile(path.join(dir, 'index.html'), page(timed, drawn, topic.title));
    const findings = await check(dir, round);
    const errors = findings.filter((f) => f.severity === 'error').length;
    const warnings = findings.filter((f) => f.severity === 'warning').length;
    const perScene = timed.scenes.map((s, i) => sceneFindings(findings, s, drawn[i]));
    await fs.writeFile(
      path.join(dir, `check-${round}.txt`),
      perScene.map((lines, i) => `## scene ${i + 1}\n${lines.join('\n')}`).join('\n\n'),
    );
    log.push(
      `round ${round}: ${errors} errors, ${warnings} warnings (by scene: ${perScene.map((l) => l.length).join('/')})`,
    );
    if (perScene.every((l) => l.length === 0) || round === MAX_ROUNDS) break;
    await Promise.all(
      timed.scenes.map(async (scene, i) => {
        if (!perScene[i].length) return;
        const reply = await chat(
          DRAW_SYSTEM,
          `${sceneBrief(script, timed, scene)}\n\nYour current blocks:\n\`\`\`css\n${drawn[i].css}\`\`\`\n\`\`\`html\n${drawn[i].html}\`\`\`\n\`\`\`js\n${drawn[i].js}\`\`\`\n\nHyperFrames check found these problems in this scene:\n${perScene[
            i
          ]
            .slice(0, 20)
            .join(
              '\n',
            )}\n\n${FIX_HINTS}\n\nKeep the same drawing and timing; fix every problem. Reply with the three corrected blocks.`,
        );
        try {
          const next = blocks(reply);
          if (!syntaxProblem(next.js)) drawn[i] = next; // never swap in broken code
        } catch {
          // keep the previous version
        }
      }),
    );
  }

  // 4. Look (image models only).
  if (VISION) {
    for (const [i, scene] of timed.scenes.entries()) {
      try {
        drawn[i] = await lookAndFix(dir, script, timed, scene, drawn[i]);
      } catch (error) {
        log.push(`look scene ${scene.n} failed: ${error.message}`);
      }
    }
    await fs.writeFile(path.join(dir, 'index.html'), page(timed, drawn, topic.title));
    const findings = await check(dir, 'after-look');
    log.push(`after look: ${findings.filter((f) => f.severity === 'error').length} errors`);
  }

  // 5. Snapshots at the end of every step.
  const at = timed.scenes.flatMap((s) =>
    s.steps.map((st) => Math.max(st.start + 0.2, st.end - 0.4).toFixed(1)),
  );
  try {
    await snapshot(dir, at, 'shots');
    log.push(`snapshots at ${at.join(',')}`);
  } catch (error) {
    log.push(`snapshot failed: ${String(error.stderr || error.message).slice(0, 400)}`);
  }
  log.push(`time ${Math.round((Date.now() - t0) / 1000)}s`);
  await fs.writeFile(path.join(dir, 'log.txt'), log.join('\n'));
  console.log(`\n== ${slug}\n${log.join('\n')}`);
}

export { page, timeScript, staticProblems };

if (!process.env.SPIKE_NO_MAIN) {
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TOPICS);
  for (const slug of wanted) {
    if (!TOPICS[slug]) {
      console.error(`unknown topic ${slug}; known: ${Object.keys(TOPICS).join(', ')}`);
      continue;
    }
    try {
      await makeTopic(slug);
    } catch (error) {
      console.error(`\n== ${slug} failed: ${error.stack || error.message}`);
    }
  }
  console.log(
    `\nmodel ${MODEL}${VISION ? ' (vision review on)' : ''}: ${usage.calls} calls, ${usage.input} input tokens, ${usage.output} output tokens`,
  );
}
