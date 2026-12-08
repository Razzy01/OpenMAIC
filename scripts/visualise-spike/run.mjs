#!/usr/bin/env node
/**
 * Visualise spike: can a configured (non-Claude) model write a HyperFrames
 * explainer that HyperFrames' own `check` accepts and that looks good?
 *
 *   node --env-file=.env.local scripts/visualise-spike/run.mjs [topic-slug ...]
 *
 * Pass 1: the model writes the tutor script (what is said, what appears).
 * We time each step from its words: the voice is the clock.
 * Pass 2: the model writes the diagram (CSS, HTML, GSAP) into our HyperFrames
 * skeleton. Then `hyperframes check --json`; problems go back to the model
 * (up to 3 rounds). Finally a snapshot at the end of every step.
 *
 * Any OpenAI-compatible endpoint works: SPIKE_BASE_URL, SPIKE_MODEL,
 * SPIKE_API_KEY (defaults: DeepSeek, deepseek-chat, DEEPSEEK_API_KEY).
 * The key is read from the environment and never printed.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const BASE = process.env.SPIKE_BASE_URL ?? 'https://api.deepseek.com';
const MODEL = process.env.SPIKE_MODEL ?? 'deepseek-chat';
const KEY = process.env.SPIKE_API_KEY ?? process.env.DEEPSEEK_API_KEY;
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

// ── Pass 1: the script ──────────────────────────────────────────────────────

const SCRIPT_SYSTEM = `You are a patient tutor planning a short animated explainer for one student. The picture is ONE diagram that grows: it starts from the simplest true picture and every step adds or changes one part, which appears when you name it. Never a list of bullet points.

Reply with ONE JSON object, no prose, no code fence:
{ "title": string,
  "idea": string,            // the one thing the student must understand, one sentence
  "steps": [                 // 6 to 9 steps
    { "say": string,         // spoken aloud: plain words, no symbols or LaTeX, 12 to 30 words
      "show": string }       // what appears or changes on the diagram at this step, concretely (shapes, labels, arrows, equations)
  ] }
Every fact must be correct for the syllabus level. The last step states the idea in one sentence.`;

function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('no JSON object in the reply');
  return JSON.parse(text.slice(start, end + 1));
}

const speakingSeconds = (text) => text.trim().split(/\s+/).length / 2.3 + 0.8;

function timeSteps(steps) {
  let t = 0.6; // the first frame is never empty: the opening picture is already there
  return steps.map((step, i) => {
    const duration = Math.round((speakingSeconds(step.say) + 1.2) * 10) / 10;
    const timed = { n: i + 1, ...step, start: Math.round(t * 10) / 10, end: Math.round((t + duration) * 10) / 10 };
    t += duration;
    return timed;
  });
}

// ── Pass 2: the composition ─────────────────────────────────────────────────

const PALETTE = {
  ground: '#FBF8F1',
  ink: '#022B42',
  teal: '#12B8A1',
  coral: '#EE4623',
  yellow: '#F5D65B',
  soft: '#E3EEF2',
};

const COMPOSE_SYSTEM = `You draw animated explainer diagrams for HyperFrames, which renders an HTML page to video by seeking a paused GSAP timeline frame by frame. You write three parts that we drop into our page skeleton.

THE CANVAS: 1920 x 1080. The element #stage is the canvas (position: relative, 1920x1080, already styled with the ground colour). Put everything inside it. Keep content inside x 96..1824, y 54..1026.

THE LOOK (Studyzi): ground ${PALETTE.ground}; ink ${PALETTE.ink} for all text and outlines; teal ${PALETTE.teal} the main colour of the subject; coral ${PALETTE.coral} for the ONE thing in focus at each step (an arrow, a moving particle, the key term); yellow ${PALETTE.yellow} for light or highlights; soft ${PALETTE.soft} for fills and regions. Font: "Inter" (400, 700). Headline 56px 700; labels 30px; small labels at least 28px. Lines 3-4px.

DRAWING: draw the subject itself with inline SVG (one <svg width="1920" height="1080" viewBox="0 0 1920 1080"> covering #stage, plus HTML for text if you like). Shapes must read as what they are: a membrane is a thick band, a protein is a rounded blob sitting in it, a molecule is a small circle with its name. Every part gets a label ON or next to it (with a short leader line if needed) that appears with it. No legend, no bullet lists, no cards in a row, no glow, no gradients, no shadows, no emoji.
Maths: write each equation as an element with data-tex="LaTeX" and no content; it is typeset before the timeline is built. Style its font-size (52-64px). Keep the working on the board: new lines appear under earlier ones, the key line highlighted in coral.

MOTION (GSAP 3): our skeleton gives you \`tl\` (a paused timeline) and \`S\` (an array of step start times in seconds, S[0] is step 1). Place every tween at an absolute time: tl.fromTo(el, {from}, {to, duration, ease}, S[i] + offset). Use fromTo only, never from or set-in-CSS start states. Everything that appears later must start hidden through its fromTo (opacity 0 / scale 0.8 / strokeDashoffset). The opening picture (step 1's first part) may be visible from time 0.
- Arrivals: ease "expo.out", 0.5-0.8 s. Lines and arrows draw in with stroke-dasharray/strokeDashoffset over 0.6-1.0 s. A moving particle (electron, proton) travels along its path with ease "power1.inOut" over 1.5-3 s.
- Each step's new part arrives within the first 1.5 s of its step, then holds still while it is read. One main move per step; everything else stays still. Nothing moves while text is being read. No looping, no repeat: -1, no yoyo forever.
- When a step changes focus, dim the previous focus (opacity 0.45) instead of removing it, so the diagram keeps growing. You may zoom or pan the whole drawing (transform on one wrapper <g> or div, ease "power2.inOut", 1.2 s) when the story moves to a detail.
- Never animate display or visibility. Never use CSS transform on an element GSAP also transforms; for SVG use GSAP's x, y, scale, transformOrigin.
- No Math.random, Date, timers, fetch, requestAnimationFrame. No external images or fonts.

TEXT ON SCREEN: a small header line at the top-left with the topic (24px, teal, 700) and the current step's title under it (44px) is allowed and changes per step. Do not write the narration on screen.

Reply with exactly three fenced blocks in this order and nothing else:
\`\`\`css
(styles; prefix ids/classes meaningfully)
\`\`\`
\`\`\`html
(the content of #stage)
\`\`\`
\`\`\`js
(tweens only, using tl and S; do not create or register the timeline)
\`\`\``;

function composeUser(topic, script, timed, total) {
  const rows = timed
    .map((s) => `Step ${s.n}  S[${s.n - 1}] = ${s.start}s, ends ${s.end}s\n  says: ${s.say}\n  shows: ${s.show}`)
    .join('\n');
  return `Topic: ${script.title}\nThe one idea: ${script.idea}\nVideo length: ${total}s.\n\nSteps (the voice is the clock; each step's part appears when it is said):\n${rows}\n\nWrite the three blocks.`;
}

function blocks(reply) {
  const get = (lang) => {
    const m = reply.match(new RegExp('```' + lang + '\\s*\\n([\\s\\S]*?)```'));
    if (!m) throw new Error(`no \`\`\`${lang} block in the reply`);
    return m[1];
  };
  return { css: get('css'), html: get('html'), js: get('js') };
}

function page({ css, html, js }, timed, total) {
  const starts = JSON.stringify(timed.map((s) => s.start));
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
${css}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="1920" data-height="1080">
  <div id="stage">
${html}
  </div>
</div>
<script>
  window.__timelines = window.__timelines || {};
  document.querySelectorAll('[data-tex]').forEach(function (el) {
    katex.render(el.getAttribute('data-tex'), el, { throwOnError: false, displayMode: false });
  });
  const tl = gsap.timeline({ paused: true });
  const S = ${starts};
  S.forEach(function (t, i) { tl.addLabel('step-' + (i + 1), t); });
  // ── model-written tweens ──
${js}
  // ── end ──
  tl.set({}, {}, ${total});
  window.__timelines["main"] = tl;
</script>
</body>
</html>
`;
}

/** Pull the findings out of `check --json`, whatever its exact shape. */
function findings(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, list: [raw.slice(0, 3000)] };
  }
  const list = [];
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === 'object') {
      const msg = v.message ?? v.msg;
      const code = v.code ?? v.rule ?? v.id;
      const sev = v.severity ?? v.level;
      if (typeof msg === 'string' && (code || sev)) {
        const fix = v.fix ?? v.Fix ?? v.suggestion;
        list.push(`[${sev ?? '?'}] ${code ?? ''} ${msg}${v.selector ? ` (${v.selector})` : ''}${v.time != null ? ` at ${v.time}s` : ''}${fix ? ` Fix: ${typeof fix === 'string' ? fix : JSON.stringify(fix)}` : ''}`);
        return;
      }
      Object.values(v).forEach(walk);
    }
  };
  walk(data);
  const ok = data.ok ?? !list.some((f) => /^\[(error|fatal)/i.test(f));
  return { ok, list: [...new Set(list)] };
}

async function check(dir) {
  try {
    const { stdout } = await run('npx', ['--yes', 'hyperframes', 'check', '--json'], {
      cwd: dir,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 240_000,
    });
    return findings(stdout);
  } catch (error) {
    return findings(String(error.stdout || error.message));
  }
}

async function makeTopic(slug) {
  const topic = TOPICS[slug];
  const dir = path.join(OUT, slug);
  await fs.mkdir(dir, { recursive: true });
  const log = [];
  const t0 = Date.now();

  const script = extractJson(await chat(SCRIPT_SYSTEM, `Topic: ${topic.title}\n${topic.request}\nReply with the JSON only.`, 3000));
  const timed = timeSteps(script.steps);
  const total = Math.ceil(timed.at(-1).end + 1.5);
  await fs.writeFile(path.join(dir, 'script.json'), JSON.stringify({ ...script, steps: timed, total }, null, 2));
  log.push(`script: ${timed.length} steps, ${total}s`);

  let user = composeUser(topic, script, timed, total);
  let reply = '';
  let result = { ok: false, list: [] };
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    reply = await chat(COMPOSE_SYSTEM, user);
    let parts;
    try {
      parts = blocks(reply);
    } catch (error) {
      log.push(`round ${round}: ${error.message}`);
      user = `${composeUser(topic, script, timed, total)}\n\nYour previous reply could not be used: ${error.message}. Reply with exactly the three fenced blocks.`;
      continue;
    }
    await fs.writeFile(path.join(dir, 'index.html'), page(parts, timed, total));
    result = await check(dir);
    log.push(`round ${round}: check ${result.ok ? 'passed' : 'failed'}, ${result.list.length} findings`);
    await fs.writeFile(path.join(dir, `check-${round}.txt`), result.list.join('\n'));
    const serious = result.list.filter((f) => !/^\[info/i.test(f));
    if (result.ok && serious.length === 0) break;
    if (round === MAX_ROUNDS) break;
    user = `${composeUser(topic, script, timed, total)}\n\nYour previous three blocks:\n${reply}\n\nHyperFrames check reported:\n${serious
      .slice(0, 25)
      .map((f) => `- ${f}`)
      .join('\n')}\n\nFix every error and every warning you can (keep the same drawing and timing). Reply with the three corrected fenced blocks.`;
  }

  const at = timed.map((s) => Math.max(s.start + 0.2, s.end - 0.4).toFixed(1)).join(',');
  try {
    await run('npx', ['--yes', 'hyperframes', 'snapshot', '--at', at, '--no-end', '--describe', 'false', '-o', 'shots'], {
      cwd: dir,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 300_000,
    });
    log.push(`snapshots at ${at}`);
  } catch (error) {
    log.push(`snapshot failed: ${String(error.stderr || error.message).slice(0, 400)}`);
  }
  log.push(`time ${Math.round((Date.now() - t0) / 1000)}s`);
  await fs.writeFile(path.join(dir, 'log.txt'), log.join('\n'));
  console.log(`\n== ${slug}\n${log.join('\n')}`);
}

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TOPICS);
for (const slug of wanted) {
  if (!TOPICS[slug]) {
    console.error(`unknown topic ${slug}; known: ${Object.keys(TOPICS).join(', ')}`);
    continue;
  }
  try {
    await makeTopic(slug);
  } catch (error) {
    console.error(`\n== ${slug} failed: ${error.message}`);
  }
}
console.log(`\nmodel ${MODEL}: ${usage.calls} calls, ${usage.input} input tokens, ${usage.output} output tokens`);
