import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';

import { boardProblems, compileBoard, parseBoard, type Board } from '@/lib/visualise/video/board';
import { parseFindings, sceneFindings, type Finding } from '@/lib/visualise/video/findings';
import { emptyFrameFindings, inkShare, stepEnds } from '@/lib/visualise/video/frames';
import { generateVideo, type VideoChecker, type VideoLimits } from '@/lib/visualise/video/generate';
import { compileExpression, EXPR_JS, GRAPH_JS } from '@/lib/visualise/video/graph';
import {
  BOARD_PALETTE,
  buildPage,
  CLASSROOM_ASSETS,
  PALETTE,
  type SceneParts,
} from '@/lib/visualise/video/page';
import {
  newLines,
  timeScript,
  validateScript,
  type VideoScript,
} from '@/lib/visualise/video/script';
import { parseVisualiseSkill } from '@/lib/visualise/video/skill';
import { prefixIds, staticProblems, syntaxProblem } from '@/lib/visualise/video/static-check';
import { prepTex, texMacros, texTags } from '@/lib/visualise/video/work';

const SKILL = parseVisualiseSkill(
  readFileSync(path.join(process.cwd(), 'skills/visualise/SKILL.md'), 'utf8'),
);

const SCRIPT: VideoScript = {
  title: 'Partial fractions',
  idea: 'A fraction with two linear factors splits into two simpler fractions.',
  kind: 'maths',
  scenes: [
    {
      title: 'Set up the identity',
      picture: 'The fraction on the left, two unknown fractions on the right.',
      steps: [
        {
          say: 'We want to split this fraction into two simpler fractions with the same bottoms.',
          show: 'the fraction',
        },
        { say: 'We write it as A over x minus one plus B over x plus two.', show: 'the identity' },
        { say: 'This is an identity, so it is true for every value of x.', show: 'identity sign' },
      ],
    },
    {
      title: 'Find A and B',
      picture: 'The identity multiplied out.',
      steps: [
        {
          say: 'Multiply both sides by the bottom to clear every fraction at once.',
          show: 'multiplied out',
        },
        { say: 'Put x equal to one: the B term vanishes and A is two.', show: 'A = 2' },
        { say: 'Put x equal to minus two: the A term vanishes and B is three.', show: 'B = 3' },
      ],
    },
  ],
};

const scene = (n: number): SceneParts => ({
  css: `#s${n}-eq { position: absolute; left: 200px; top: 300px; }`,
  html: `<div id="s${n}-eq" data-tex="\\frac{A}{x-1}"></div>`,
  js: `appear('#s${n}-eq', S[0], 'rise');\ndim('#s${n}-eq', S[1]);`,
});
const blocks = (parts: SceneParts) =>
  `\`\`\`css\n${parts.css}\n\`\`\`\n\`\`\`html\n${parts.html}\n\`\`\`\n\`\`\`js\n${parts.js}\n\`\`\``;

describe('visualise skill', () => {
  it('has the four sections the generator, planner and agent read', () => {
    expect(SKILL.script).toMatch(/2 or 3 scenes/);
    expect(SKILL.drawing).toMatch(/Use the space/);
    expect(SKILL.planning).toMatch(/process/);
    expect(SKILL.chat).toMatch(/Visual/);
  });

  it('names a missing section', () => {
    expect(() => parseVisualiseSkill('---\nname: x\n---\n## Script\nrules')).toThrow(
      /Planning|planning/,
    );
  });
});

describe('video script', () => {
  it('accepts a good script and times it from the voice', () => {
    expect(validateScript(SCRIPT).ok).toBe(true);
    const estimated = timeScript(SCRIPT);
    const measured = timeScript(SCRIPT, [10, 10, 10, 10, 10, 10]);
    expect(measured.total).toBeGreaterThan(estimated.total);
    expect(measured.scenes[0].steps[1].start - measured.scenes[0].steps[0].start).toBeCloseTo(
      11.2,
      1,
    );
    // Scenes follow each other with no gap.
    expect(measured.scenes[0].end).toBe(measured.scenes[1].start);
  });

  it('rejects symbols in speech and too few steps', () => {
    const bad = structuredClone(SCRIPT);
    bad.scenes[0].steps[0].say = 'We split x^2 into parts.';
    bad.scenes[1].steps = bad.scenes[1].steps.slice(0, 2);
    bad.scenes[0].steps = bad.scenes[0].steps.slice(0, 2);
    const checked = validateScript(bad);
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.problems.join('\n')).toMatch(/4 steps; a maths video has 6 to 24/);
      expect(checked.problems.join('\n')).toMatch(/step 1 "say"/);
    }
  });
});

describe('page and static checks', () => {
  const timed = timeScript(SCRIPT);

  it('builds a page whose script parses and loads no CDN', () => {
    const html = buildPage(timed, [scene(1), scene(2)], {
      topic: 'Partial fractions',
      assets: CLASSROOM_ASSETS,
    });
    expect(html).toContain('/vendor/gsap.min.js');
    expect(html).not.toMatch(/cdn\.|https?:\/\//);
    expect(html).toContain('data-duration="' + timed.total + '"');
    const inline = html.match(/<script>\n([\s\S]*?)<\/script>/)![1];
    expect(() => new Script(inline)).not.toThrow();
  });

  it('lets a scene reuse our names but reports broken code with its line', () => {
    expect(syntaxProblem('const S = 1;\nappear("#s1-a", S, "fade");')).toBe('');
    expect(syntaxProblem("appear('#s1-a', S[0]);\nappear('#s1-b', S[1] 'fade');")).toMatch(
      /line 2: appear\('#s1-b'/,
    );
  });

  it('catches foreign ids, raw gsap, scripts and repeated first appearances', () => {
    const problems = staticProblems(SCRIPT, timed.scenes[0], {
      css: '',
      html: '<div id="x">1/2</div><script>alert(1)</script>',
      js: "gsap.to('#a', {}); appear('#s1-a', 1); appear('#s1-a', 2);",
    });
    const text = problems.join('\n');
    expect(text).toMatch(/ids must start with s1-/);
    expect(text).toMatch(/no gsap or tl calls/);
    expect(text).toMatch(/no <script> tags/);
    expect(text).toMatch(/more than once/);
    expect(text).toMatch(/plain text/);
    expect(staticProblems(SCRIPT, timed.scenes[0], scene(1))).toEqual([]);
  });

  it('sends each scene only its own findings, naming the element', () => {
    const raw = JSON.stringify({
      findings: [
        {
          code: 'content_overlap',
          severity: 'error',
          message: 'Two text blocks overlap',
          selector: '#s2-eq',
          time: 30,
        },
        { code: 'composition_file_too_large', severity: 'warning', message: 'big file' },
        { code: 'contrast_aa_failure', severity: 'warning', message: 'low contrast', time: 2 },
      ],
    });
    const findings = parseFindings(raw);
    expect(findings.map((f) => f.code)).toEqual(['content_overlap', 'contrast_aa_failure']);
    expect(sceneFindings(findings, timed.scenes[1], scene(2))[0]).toMatch(
      /s2-eq \("\\frac\{A\}\{x-1\}"\)/,
    );
    expect(sceneFindings(findings, timed.scenes[0], scene(1))).toEqual([
      expect.stringMatching(/contrast/),
    ]);
  });

  it('groups findings on the pieces of an equation into one, with the text and where it is', () => {
    const piece = (text: string, x: number) => ({
      code: 'content_overlap',
      severity: 'error',
      message: 'Two text blocks overlap',
      selector: 'span.mord',
      time: 11.6,
      text,
      bbox: { x, y: 341, width: 40, height: 91 },
    });
    const findings = parseFindings(
      JSON.stringify([piece('y', 340), piece('=', 402), piece('5', 847)]),
    );
    const lines = sceneFindings(findings, timed.scenes[0], scene(1));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Text: "y" "=" "5".');
    expect(lines[0]).toContain('Around x 340..887, y 341..432.');
  });
});

describe('generateVideo', () => {
  // Blocks are how diagrams are drawn; worked maths goes on the board (tested below).
  const DIAGRAM: VideoScript = { ...SCRIPT, kind: 'diagram' };
  const limits: VideoLimits = {
    scriptAttempts: 3,
    drawAttempts: 3,
    checkRounds: 3,
    lookRounds: 1,
    modelCalls: 20,
    timeMs: 60_000,
  };
  const overlap: Finding = {
    severity: 'error',
    code: 'content_overlap',
    message: 'Two text blocks overlap',
    selector: '#s2-eq',
    raw: '{"selector":"#s2-eq"}',
  };

  function fakeChecker(rounds: Finding[][]): VideoChecker & { pages: string[] } {
    const pages: string[] = [];
    return {
      pages,
      assets: CLASSROOM_ASSETS,
      async check(html) {
        pages.push(html);
        return rounds[Math.min(pages.length - 1, rounds.length - 1)];
      },
      async snapshot(_html, seconds) {
        return seconds.map(() => new Uint8Array([1]));
      },
    };
  }

  it('repairs the script, draws, fixes the scene the checker blamed and keeps the clean version', async () => {
    const bad = structuredClone(DIAGRAM);
    bad.scenes[0].steps[0].say = 'We split \\frac{1}{2}.';
    const fixed = { ...scene(2), css: '#s2-eq { position: absolute; left: 900px; top: 600px; }' };
    const prompts: string[] = [];
    const replies = [
      JSON.stringify(bad),
      JSON.stringify(DIAGRAM),
      blocks(scene(1)),
      blocks(scene(2)),
      blocks(fixed),
    ];
    const checker = fakeChecker([[overlap], []]);
    const result = await generateVideo(
      { topic: 'Partial fractions', level: 'A-level maths' },
      {
        skill: SKILL,
        checker,
        callModel: async (_system, prompt) => {
          prompts.push(prompt);
          // Scenes are drawn in parallel: answer each by the scene it asks for.
          if (prompt.includes('DRAW SCENE 2') && prompt.includes('HyperFrames check found'))
            return blocks(fixed);
          if (prompt.includes('DRAW SCENE 1')) return blocks(scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(scene(2));
          return replies.shift()!;
        },
        measureSpeech: async () => 5,
      },
      limits,
    );
    expect(prompts[1]).toMatch(/Problems:\n- step 1 "say"/);
    expect(
      prompts.some((p) => p.includes('HyperFrames check found') && p.includes('DRAW SCENE 2')),
    ).toBe(true);
    expect(
      prompts.some((p) => p.includes('HyperFrames check found') && p.includes('DRAW SCENE 1')),
    ).toBe(false);
    expect(result.errors).toBe(0);
    expect(result.drawn[1].css).toContain('left: 900px');
    expect(result.html).toContain('/vendor/gsap.min.js');
    expect(
      result.timed.scenes[0].steps[1].start - result.timed.scenes[0].steps[0].start,
    ).toBeCloseTo(6.2, 1);
    expect(result.modelCalls).toBe(5);
  });

  it('asks again with less thinking when a reply comes back empty, and keeps it less', async () => {
    const calls: { prompt: string; lean: boolean }[] = [];
    let emptied = false;
    const result = await generateVideo(
      { topic: 'Partial fractions' },
      {
        skill: SKILL,
        checker: fakeChecker([[]]),
        callModel: async (_system, prompt, options) => {
          calls.push({ prompt, lean: Boolean(options?.lessThinking) });
          // The first scene's first answer is all thinking: nothing comes back.
          if (prompt.includes('DRAW SCENE 1') && !emptied) {
            emptied = true;
            return '';
          }
          if (prompt.includes('DRAW SCENE 1')) return blocks(scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(scene(2));
          return JSON.stringify(DIAGRAM);
        },
      },
      limits,
    );
    expect(result.errors).toBe(0);
    const scene1 = calls.filter((c) => c.prompt.includes('DRAW SCENE 1'));
    expect(scene1.map((c) => c.lean)).toEqual([false, true]);
    expect(calls[0].lean).toBe(false);
    expect(result.log.some((line) => line.startsWith('empty reply'))).toBe(true);
  });

  it('never swaps in a fix with broken code, and keeps the best checked version', async () => {
    const checker = fakeChecker([[overlap], [overlap, overlap]]);
    const result = await generateVideo(
      { topic: 'Partial fractions' },
      {
        skill: SKILL,
        checker,
        callModel: async (_system, prompt) => {
          if (prompt.includes('HyperFrames check found'))
            return blocks({ ...scene(2), js: 'appear(' });
          if (prompt.includes('DRAW SCENE 1')) return blocks(scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(scene(2));
          return JSON.stringify(DIAGRAM);
        },
      },
      { ...limits, checkRounds: 2 },
    );
    expect(result.drawn[1].js.trim()).toBe(scene(2).js);
    expect(result.errors).toBe(1);
  });

  it('keeps the best version of each scene, even when one repair round mends one and spoils another', async () => {
    const mended = { ...scene(1), css: '#s1-eq { position: absolute; left: 901px; top: 300px; }' };
    const spoiled = { ...scene(2), css: '#s2-eq { position: absolute; left: 50px; top: 300px; }' };
    const on = (n: number): Finding => ({
      severity: 'error',
      code: 'label_overlap',
      message: 'A label lies across a line',
      raw: `{"selector":"#s${n}-eq"}`,
    });
    const pages: string[] = [];
    // The checker judges the page it is given: scene 1 is fine once mended, and
    // the spoiled scene 2 has two problems where the first draft had one.
    const checker: VideoChecker = {
      assets: CLASSROOM_ASSETS,
      async check(html) {
        pages.push(html);
        return [
          ...(html.includes('left: 901px') ? [] : [on(1)]),
          on(2),
          ...(html.includes('left: 50px') ? [{ ...on(2), message: 'Two labels overlap' }] : []),
        ];
      },
      async snapshot(_html, seconds) {
        return seconds.map(() => new Uint8Array([1]));
      },
    };
    const result = await generateVideo(
      { topic: 'Partial fractions' },
      {
        skill: SKILL,
        checker,
        callModel: async (_system, prompt) => {
          const repair = prompt.includes('HyperFrames check found');
          if (prompt.includes('DRAW SCENE 1')) return blocks(repair ? mended : scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(repair ? spoiled : scene(2));
          return JSON.stringify(DIAGRAM);
        },
      },
      { ...limits, checkRounds: 2 },
    );
    // Round 1 and round 2 both had two errors; the mix of their best scenes has one.
    expect(result.drawn[0].css).toContain('left: 901px');
    expect(result.drawn[1].css).toContain('left: 200px');
    expect(result.errors).toBe(1);
    expect(pages).toHaveLength(3);
    expect(result.log.some((line) => line.startsWith('best of each scene: 1 errors'))).toBe(true);
  });

  it('stops at the model-call budget', async () => {
    await expect(
      generateVideo(
        { topic: 'Partial fractions' },
        { skill: SKILL, checker: fakeChecker([[]]), callModel: async () => 'not json' },
        { ...limits, modelCalls: 2 },
      ),
    ).rejects.toThrow(/budget/);
  });

  it('only image models look at the frames, and a look that adds errors is dropped', async () => {
    const looked: number[] = [];
    const checker = fakeChecker([[], [overlap]]);
    const result = await generateVideo(
      { topic: 'Partial fractions' },
      {
        skill: SKILL,
        checker,
        callModel: async (_system, prompt) => {
          if (prompt.includes('DRAW SCENE 1')) return blocks(scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(scene(2));
          return JSON.stringify(DIAGRAM);
        },
        lookModel: async (_system, prompt, images) => {
          looked.push(images.length);
          return blocks(
            prompt.includes('DRAW SCENE 1')
              ? { ...scene(1), css: '#s1-eq { left: 1px; }' }
              : scene(2),
          );
        },
      },
      limits,
    );
    expect(looked).toEqual([3, 3]);
    expect(result.errors).toBe(0);
    expect(result.drawn[0].css).not.toContain('left: 1px');
  });

  it('checks at every step end and sends a scene its blank frames to fix', async () => {
    const checked: (number[] | undefined)[] = [];
    let round = 0;
    const checker: VideoChecker = {
      assets: CLASSROOM_ASSETS,
      async check(_html, seconds) {
        checked.push(seconds);
        return [];
      },
      async snapshot(_html, seconds) {
        return seconds.map(() => new Uint8Array([1]));
      },
      // Round 1: scene 2's last step goes blank; after the fix it is fine.
      async frames() {
        return round++ === 0
          ? [0.1, 0.12, 0.15, 0.1, 0.12, 0.01]
          : [0.1, 0.12, 0.15, 0.1, 0.12, 0.14];
      },
    };
    const fixed = { ...scene(2), css: '#s2-eq { position: absolute; left: 700px; top: 500px; }' };
    const result = await generateVideo(
      { topic: 'Partial fractions' },
      {
        skill: SKILL,
        checker,
        callModel: async (_system, prompt) => {
          if (prompt.includes('DRAW SCENE 2') && prompt.includes('[error] frame_mostly_empty'))
            return blocks(fixed);
          if (prompt.includes('DRAW SCENE 1')) return blocks(scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(scene(2));
          return JSON.stringify(DIAGRAM);
        },
      },
      limits,
    );
    expect(checked[0]).toEqual(stepEnds(result.timed));
    expect(result.errors).toBe(0);
    expect(result.drawn[1].css).toContain('left: 700px');
  });
});

describe('graph helper', () => {
  it('reads formulas the way they are written in class', () => {
    const at = (f: string, x: number) => compileExpression(f)(x);
    expect(at('(x+3)^2 - 4', -3)).toBe(-4);
    expect(at('2x^2', 3)).toBe(18);
    expect(at('-x^2', 2)).toBe(-4);
    expect(at('3(x+1)', 1)).toBe(6);
    expect(at('(x-1)(x+2)', 2)).toBe(4);
    expect(at('2sin x', Math.PI / 2)).toBeCloseTo(2);
    expect(at('sin(pi/2) + e^0', 0)).toBeCloseTo(2);
    expect(at('ln x', Math.E)).toBeCloseTo(1);
    expect(at('1/x', 4)).toBe(0.25);
    expect(() => compileExpression('(x+1')).toThrow(/not closed/);
    expect(() => compileExpression('y + 1')).toThrow(/unknown name "y"/);
  });

  it('plots the curve from the formula, with the vertex where the maths puts it', () => {
    const host = {
      id: 's2-graph',
      clientWidth: 1000,
      clientHeight: 740,
      style: {} as Record<string, string>,
      innerHTML: '',
      children: [] as unknown[],
      appendChild(child: unknown) {
        this.children.push(child);
      },
    };
    const run = new Function(
      'document',
      'getComputedStyle',
      'katex',
      'console',
      `const COLORS = ${JSON.stringify(PALETTE)};\n${EXPR_JS}\n${GRAPH_JS}\nreturn graph;`,
    );
    const errors: string[] = [];
    const graph = run(
      { querySelector: (sel: string) => (sel === '#s2-graph' ? host : null) },
      () => ({ position: 'absolute' }),
      {},
      { error: (m: string) => errors.push(m) },
    );
    graph('#s2-graph', {
      x: [-7, 2],
      y: [-5, 8],
      curves: [{ id: 's2-curve', f: '(x+3)^2 - 4' }],
      dots: [{ id: 's2-vertex', at: [-3, -4] }],
      guides: [{ id: 's2-gx', x: -3, to: -4 }],
    });
    expect(errors).toEqual([]);
    // Plot area: x 76..960 for -7..2, y 684..30 for -5..8.
    const X = 76 + (4 / 9) * 884;
    const Y = 684 - (1 / 13) * 654;
    expect(host.innerHTML).toContain(
      `id="s2-vertex" cx="${Math.round(X * 10) / 10}" cy="${Math.round(Y * 10) / 10}"`,
    );
    const d = host.innerHTML.match(/id="s2-curve" d="([^"]+)"/)![1];
    const points = [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ]);
    const lowest = points.reduce((a, b) => (b[1] > a[1] ? b : a));
    expect(lowest[0]).toBeCloseTo(X, -1);
    expect(lowest[1]).toBeCloseTo(Y, 0);
    expect(host.innerHTML).toContain('id="s2-graph-axes"');

    graph('#s2-missing', {});
    expect(errors[0]).toMatch(/no element #s2-missing/);
  });
});

describe('frame and layout checks', () => {
  const timed = timeScript(SCRIPT);

  it('treats text cut off at the canvas edge as an error', () => {
    const [finding] = parseFindings(
      JSON.stringify({
        layout: {
          findings: [
            {
              code: 'canvas_overflow',
              severity: 'info',
              message: 'Text extends outside',
              time: timed.scenes[1].start + 1,
            },
          ],
        },
      }),
    );
    expect(finding.severity).toBe('error');
    expect(sceneFindings([finding], timed.scenes[1], scene(2))[0]).toMatch(/canvas_overflow/);
  });

  it('flags a frame that is empty or shows far less than before', () => {
    const findings = emptyFrameFindings(timed, [0.1, 0.12, 0.02, 0.001, 0.05, 0.06]);
    expect(findings.map((f) => f.message)).toEqual([
      expect.stringMatching(/end of step 3 the scene shows much less/),
      expect.stringMatching(/step 4 is almost empty/),
    ]);
    // Routed to the scene by its time.
    expect(sceneFindings(findings, timed.scenes[1], scene(2))).toHaveLength(1);
    expect(emptyFrameFindings(timed, [0.05, 0.1, 0.12, 0.05, 0.06, 0.07])).toEqual([]);
  });

  it('measures how much of a frame is drawn, below the header', () => {
    const width = 100;
    const height = 100;
    const data = new Uint8Array(width * height * 3);
    for (let i = 0; i < data.length; i += 3) data.set([0xfb, 0xf8, 0xf1], i);
    expect(inkShare({ width, height, channels: 3, data })).toBe(0);
    // Ink the bottom half.
    for (let i = (width * height * 3) / 2; i < data.length; i += 3) data.set([2, 43, 66], i);
    // Rows 17..99 in steps of 2 are measured (42); rows 50..98 are inked (25).
    expect(inkShare({ width, height, channels: 3, data })).toBeCloseTo(25 / 42, 5);
  });

  it('rejects elements made by script, hidden elements and bad graphs', () => {
    const problems = staticProblems(SCRIPT, timed.scenes[1], {
      css: '#s2-zoom { display: none; }',
      html: '<g id="s2-zoom"></g><div id="s2-graph"></div>',
      js: "const d = document.createElement('div'); d.textContent = 'x';\ngraph('#s2-plot', { x: [0, 1], y: [0, 1], curves: [{ id: 'curve', f: '(x+1' }] });",
    });
    const text = problems.join('\n');
    expect(text).toMatch(/js makes or changes elements/);
    expect(text).toMatch(/never hide elements/);
    expect(text).toMatch(/no element with id s2-plot/);
    expect(text).toMatch(/cannot read the formula "\(x\+1"/);
    expect(text).toMatch(/graph part ids must start with s2-: curve/);
    expect(
      staticProblems(SCRIPT, timed.scenes[1], {
        css: '',
        html: '<div id="s2-graph" style="position:absolute;left:260px;top:220px;width:1000px;height:740px"></div><div id="s2-eq" data-tex="x^2"></div>',
        js: "graph('#s2-graph', { x: [-7, 2], y: [-5, 8], curves: [{ id: 's2-curve', f: '(x+3)^2 - 4' }] });\nappear('#s2-graph-axes', S[0]);\ndraw('#s2-curve', S[0] + 0.5, 1.5);\nappear('#s2-eq', S[1]);",
      }),
    ).toEqual([]);
  });

  it('names animated elements that are not in the scene', () => {
    const problems = staticProblems(SCRIPT, timed.scenes[1], {
      css: '',
      html: '<div id="s2-eq" data-tex="x"></div><span id=\'s2-note\' class="s2-lbl big">note</span><div id="s2-graph"></div>',
      js: [
        "graph('#s2-graph', { x: [0, 1], y: [0, 1], curves: [{ id: 's2-curve', f: 'x' }] });",
        "appear('#s2-graph-axes', S[0]); draw('#s2-curve', S[0]);",
        "appear('#s2-eq, #s2-note', S[0]); dim('.s2-lbl', S[1]);",
        "appear('#s2-product-left', S[1]); hide('#s2-eq .s2-gone', S[1]);",
        'for (const i of [1]) focus(`#s2-p${i}`, S[1]);',
      ].join('\n'),
    });
    const line = problems.find((p) => p.startsWith('these are animated'));
    expect(line).toContain('#s2-product-left, .s2-gone.');
    expect(line).not.toMatch(/s2-curve|s2-graph-axes|s2-note|\.s2-lbl/);
  });

  it('treats a GSAP target that is not found as an error for its scene', () => {
    const findings = parseFindings(
      JSON.stringify({
        runtime: {
          findings: [
            {
              code: 'console_warning',
              severity: 'warning',
              message: 'GSAP target #s2-product-left not found.',
              time: 0,
            },
          ],
        },
      }),
    );
    expect(findings[0].severity).toBe('error');
    expect(sceneFindings(findings, timed.scenes[1], scene(2))[0]).toMatch(/s2-product-left/);
    expect(sceneFindings(findings, timed.scenes[0], scene(1))).toEqual([]);
  });

  it('reports a label lying on a line as an error at its moment, for its scene', () => {
    const findings = parseFindings(
      JSON.stringify({
        runtime: {
          findings: [
            {
              code: 'console_warning',
              severity: 'warning',
              selector: '[data-composition-id]',
              message:
                'label_overlap at 48s: the label "Shaft" (#s2-label-shaft) lies across the polyline #s2-arrow around x 1052, y 504. Move the label.',
            },
          ],
        },
      }),
    );
    expect(findings[0]).toMatchObject({ code: 'label_overlap', severity: 'error', time: 48 });
    expect(findings[0].message).toMatch(/^the label "Shaft"/);
    expect(sceneFindings(findings, timed.scenes[1], scene(2))[0]).toMatch(
      /label_overlap: the label "Shaft"/,
    );
    expect(sceneFindings(findings, timed.scenes[0], scene(1))).toEqual([]);
  });

  it('reports flowing dots off their line as an error at its moment', () => {
    const findings = parseFindings(
      JSON.stringify({
        runtime: {
          findings: [
            {
              code: 'console_warning',
              severity: 'warning',
              selector: '[data-composition-id]',
              message:
                'flow_off_path at 22s: the dots of #s1-current run where nothing is drawn for 40% of their path.',
            },
          ],
        },
      }),
    );
    expect(findings[0]).toMatchObject({ code: 'flow_off_path', severity: 'error', time: 22 });
    expect(findings[0].message).toMatch(/^the dots of #s1-current/);
  });

  it('runs the label audit only in check builds, and skips graphs', () => {
    const plain = buildPage(timed, [scene(1), scene(2)], {
      topic: 'Motor',
      assets: CLASSROOM_ASSETS,
    });
    expect(plain).not.toContain('labelAudit');
    const checked = buildPage(timed, [scene(1), scene(2)], {
      topic: 'Motor',
      assets: CLASSROOM_ASSETS,
      audit: [{ t: 2, n: 1 }],
    });
    const inline = checked.match(/<script>\n([\s\S]*?)<\/script>/)![1];
    expect(inline).toContain('labelAudit([{"t":2,"n":1}]);');
    expect(inline).toContain("closest('[data-graph]')");
    expect(() => new Script(inline)).not.toThrow();
  });

  it('gives ids the scene prefix they are missing, with every reference', () => {
    const fixed = prefixIds(
      {
        css: '#coil { stroke: #fff; } #coil-b {}',
        html: '<div id="s2"><svg><path id="coil" marker-end="url(#tip)"/><marker id="tip"/></svg><span id="s2-ok"></span></div>',
        js: "appear('#coil', S[0]); draw('#s2 #coil', S[1]); document.getElementById('tip');",
      },
      2,
    );
    expect(fixed.html).toContain('id="s2-scene"');
    expect(fixed.html).toContain('id="s2-coil"');
    expect(fixed.html).toContain('url(#s2-tip)');
    expect(fixed.html).toContain('id="s2-ok"');
    expect(fixed.css).toBe('#s2-coil { stroke: #fff; } #coil-b {}');
    expect(fixed.js).toBe(
      "appear('#s2-coil', S[0]); draw('#s2-scene #s2-coil', S[1]); document.getElementById('s2-tip');",
    );
  });

  it('builds a page with the graph helper inside', () => {
    const html = buildPage(timed, [scene(1), scene(2)], {
      topic: 'Graphs',
      assets: CLASSROOM_ASSETS,
    });
    const inline = html.match(/<script>\n([\s\S]*?)<\/script>/)![1];
    expect(inline).toContain('function graph(sel, spec)');
    expect(inline).toMatch(
      /camera, graph, write, transform, strike, mark, trace, pulse, turn, flow\);/,
    );
    expect(inline).toContain('function turn(sel, t, dur, by, about, how)');
    expect(inline).toContain('function flow(sel, points, t, dur, color)');
    expect(() => new Script(inline)).not.toThrow();
  });
});

describe('worked maths', () => {
  const timed = timeScript(SCRIPT);
  const LINES = [
    '<div class="work" id="s2-work" style="left:140px;top:230px;width:1100px;height:760px">',
    '<div class="line" id="s2-l1" data-tex="\\frac{[[n:5x+1]]}{(x-1)(x+2)} = \\frac{[[a:A]]}{x-1} + \\frac{[[b:B]]}{x+2}"></div>',
    '<div class="line" id="s2-l2" data-from="s2-l1" data-why="multiply both sides" data-tex="[[n:5x+1]] = [[a:A]](x+2) + [[b:B]](x-1)"></div>',
    '<div class="line" id="s2-l3" data-from="s2-l2" data-tex="[[n:6]] = [[a:3A]]"></div>',
    '</div>',
  ].join('\n');
  const JS =
    "write('#s2-l1', S[0]);\ntransform('#s2-l2', S[1]);\ntransform('#s2-l3', S[2]);\nstrike('#s2-l2 .wk-b', S[2] + 2);\nmark('#s2-l3', S[2] + 3);";

  it('turns tags into classes KaTeX keeps', () => {
    expect(texTags('[[n:5x+1]] = [[a2:A]](x+2)')).toEqual(['n', 'a2']);
    expect(prepTex('[[n:5x+1]] = [[a:\\frac{A}{2}]]')).toBe(
      '\\htmlClass{wk-n}{5x+1} = \\htmlClass{wk-a}{\\frac{A}{2}}',
    );
  });

  it('accepts lines of working that carry their pieces down', () => {
    expect(staticProblems(SCRIPT, timed.scenes[1], { css: '', html: LINES, js: JS })).toEqual([]);
  });

  it('catches broken LaTeX, open tags, lines from nowhere and the wrong move', () => {
    const html = [
      '<div class="work" id="s2-work">',
      '<div class="line" id="s2-l1" data-tex="\\frac{[[n:5x+1]]}{(x-1)"></div>',
      '<div class="line" id="s2-l2" data-from="s2-l9" data-tex="[[n:5x+1 = 3"></div>',
      '<div class="line" id="s2-l3" data-from="s2-l1" data-tex="[[m:6]] = 3A"></div>',
      '<div class="line" id="s2-l4" data-tex="A = 2"></div>',
      '</div>',
    ].join('\n');
    const js =
      "write('#s2-l1', S[0]); write('#s2-l3', S[1]); transform('#s2-l4', S[2]); strike('#s2-l1 .wk-q', S[2]);";
    const text = staticProblems(SCRIPT, timed.scenes[1], { css: '', html, js }).join('\n');
    expect(text).toMatch(/#s2-l1: the LaTeX does not read/);
    expect(text).toMatch(/#s2-l2: every \[\[name: \.\.\.\]\] tag needs its closing/);
    expect(text).toMatch(/data-from="s2-l9", which must be the id of a line above/);
    expect(text).toMatch(/#s2-l3 comes from #s2-l1 but no tagged piece carries over/);
    expect(text).toMatch(/use transform\('#s2-l3', t\)/);
    expect(text).toMatch(/transform\('#s2-l4'\) needs data-from/);
    expect(text).toMatch(/nothing in the scene has them: \.wk-q/);
  });

  it('builds a page with the worked-maths moves, the work box and the pen', () => {
    const html = buildPage(timed, [scene(1), { css: '', html: LINES, js: JS }], {
      topic: 'Partial fractions',
      assets: CLASSROOM_ASSETS,
    });
    const inline = html.match(/<script>\n([\s\S]*?)<\/script>/)![1];
    for (const name of [
      'function write(',
      'function transform(',
      'function strike(',
      'function mark(',
      'function trace(',
      'work-roll',
    ]) {
      expect(inline).toContain(name);
    }
    expect(inline).toContain("ctx.command === '\\\\htmlClass'");
    expect(GRAPH_JS).toContain('-pen');
    expect(() => new Script(inline)).not.toThrow();
  });

  it('gives worked maths a longer script than a diagram', () => {
    const long = structuredClone(SCRIPT);
    long.scenes.push(structuredClone(SCRIPT.scenes[1]), structuredClone(SCRIPT.scenes[1]));
    expect(validateScript(long).ok).toBe(true);
    const checked = validateScript({ ...long, kind: 'diagram' });
    expect(checked.ok).toBe(false);
    if (!checked.ok)
      expect(checked.problems.join('\n')).toMatch(/4 scenes; a diagram video has 2 to 3/);
  });

  it('catches LaTeX backslashes that a js string would eat', () => {
    const html = '<div id="s2-graph"></div>';
    const bad =
      "graph('#s2-graph', { x: [0, 1], y: [0, 1], notes: [{ id: 's2-n', at: [0, 0], tex: '(0,\\,-\\frac12)' }] });";
    const good =
      "graph('#s2-graph', { x: [0, 1], y: [0, 1], notes: [{ id: 's2-n', at: [0, 0], tex: '(0,\\\\,-\\\\frac12)' }] });";
    expect(staticProblems(SCRIPT, timed.scenes[1], { css: '', html, js: bad }).join('\n')).toMatch(
      /backslash must be written twice/,
    );
    expect(
      staticProblems(SCRIPT, timed.scenes[1], { css: '', html, js: good }).join('\n'),
    ).not.toMatch(/backslash/);
  });

  it('sends back a maths step that writes several lines, and loose working outside a work box', () => {
    expect(newLines('The line becomes 6 = 3A + 0; then 6 = 3A; then A = 2.')).toBe(3);
    expect(newLines("Write 'Let x = 1:' below; then substitute: 5(1) + 1 = A(1 + 2) + B(0).")).toBe(
      1,
    );
    const crammed = structuredClone(SCRIPT);
    crammed.scenes[1].steps[1].show = '6 = 3A + 0; then 6 = 3A; then A = 2';
    const checked = validateScript(crammed);
    expect(!checked.ok && checked.problems.join('\n')).toMatch(
      /step 5 shows more than two new lines/,
    );
    const loose = staticProblems(SCRIPT, timed.scenes[1], {
      css: '',
      html: '<div id="s2-a" data-tex="x+1"></div><div id="s2-b" data-tex="x=2"></div>',
      js: "appear('#s2-a', S[0]); appear('#s2-b', S[1]);",
    });
    expect(loose.join('\n')).toMatch(/put the lines in a <div class="work"> box/);
  });
});

describe('maths board', () => {
  const timed = timeScript(SCRIPT);
  const scene2 = timed.scenes[1];
  // Scene 2 has three steps: multiply out, x = 1, x = -2.
  const BOARD: Board = {
    pin: '5x+1 \\equiv A\\yellow{(x+2)} + B\\teal{(x-1)}',
    rows: [
      { id: 'r1', tex: '5(1)+1 = A(1+2) + [[b:B(1-1)]]' },
      { id: 'r2', from: 'r1', tex: '[[t:6 = 3A]] + [[b:\\coral{B \\times 0}]]' },
      { id: 'r3', from: 'r2', tex: '[[t:6 = 3A]] \\Rightarrow [[a:A = 2]]' },
    ],
    steps: [
      { caption: 'Why $x = 1$? It makes $\\teal{(x-1)}$ **zero**.', do: ['pulse pin'] },
      { do: ['write r1', 'strike r1.b', 'write r2'] },
      { caption: 'Divide both sides by 3: **A = 2**.', do: ['write r3', 'mark r3.a'] },
    ],
  };
  const problemsOf = (board: unknown) => {
    const parsed = parseBoard(JSON.stringify(board));
    return parsed.ok ? boardProblems(parsed.board, scene2) : parsed.problems;
  };

  it('accepts a good board and puts back backslashes JSON ate', () => {
    expect(problemsOf(BOARD)).toEqual([]);
    // "\frac" written with one backslash arrives as a form feed and "rac".
    const parsed = parseBoard(
      '{"pin": "\\frac{1}{2}", "rows": [], "steps": [{"caption": "x", "do": []}]}',
    );
    expect(parsed.ok && parsed.board.pin).toBe('\\frac{1}{2}');
  });

  it('catches moves out of order, missing pieces and wrong step counts', () => {
    const bad = structuredClone(BOARD);
    bad.steps = [
      { do: ['strike r1.b', 'write r1'] },
      { do: ['write r1', 'pulse r2.zz', 'write r2', 'fly r3'] },
    ];
    const text = problemsOf(bad).join('\n');
    expect(text).toMatch(/"steps" has 2 entries; this scene has 3 steps/);
    expect(text).toMatch(/r1 is not written yet/);
    expect(text).toMatch(/r1 is written twice/);
    expect(text).toMatch(/r2 is not written yet/);
    expect(text).toMatch(/r2 has no piece tagged \[\[zz:/);
    expect(text).toMatch(/a move is "verb target"/);
    expect(text).toMatch(/rows never written: r3/);
  });

  it('catches broken LaTeX, a "from" that names nothing, and LaTeX loose in a caption', () => {
    const bad = structuredClone(BOARD);
    bad.rows[1].tex = '6 = 3A + \\frac{1}{';
    bad.rows[2].from = 'r9';
    bad.steps[0].caption = 'Put \\frac{1}{2} here';
    const text = problemsOf(bad).join('\n');
    expect(text).toMatch(/row r2: the LaTeX does not read/);
    expect(text).toMatch(/row r3 has "from": "r9", which must be "pin" or a row above it/);
    expect(text).toMatch(/step 1 caption has LaTeX outside \$/);
  });

  it('writes a row plainly when nothing carries down, and lets a row come from the pin', () => {
    const loose = structuredClone(BOARD);
    loose.rows[2].tex = '6 = 3A \\Rightarrow A = 2';
    loose.steps[2].do = ['write r3'];
    expect(problemsOf(loose)).toEqual([]);
    expect(compileBoard(loose, scene2).html).toContain('<div class="bd-row" id="s2-r3" data-tex');
    const fromPin = structuredClone(BOARD);
    fromPin.rows[0].from = 'pin';
    expect(problemsOf(fromPin)).toEqual([]);
  });

  it('builds graphs one part at a time and checks every part is shown', () => {
    const graph: Board = {
      pin: 'y = \\frac{5x+1}{(x-1)(x+2)}',
      rows: [],
      graph: {
        x: [-6, 5],
        y: [-6, 6],
        curves: [{ id: 'curve', f: '(5x+1)/((x-1)(x+2))' }],
        dots: [],
        guides: [{ id: 'va', x: 1, dashed: true }],
        notes: [{ id: 'van', at: [1, 5], tex: 'x = 1', place: 'right' }],
      },
      steps: [{ do: ['show axes'] }, { do: ['show va', 'show van'] }, { do: ['show curve'] }],
    };
    expect(problemsOf(graph)).toEqual([]);
    const unshown = structuredClone(graph);
    unshown.steps[2].do = [];
    unshown.graph!.curves[0].f = '(5x+1)/(x-1)(x+2';
    const text = problemsOf(unshown).join('\n');
    expect(text).toMatch(/graph parts never shown: curve/);
    expect(text).toMatch(/curve curve: cannot read the formula/);
    const parts = compileBoard(graph, scene2);
    expect(parts.js).toContain("appear('#s2-graph-axes'");
    expect(parts.js).toContain("draw('#s2-va'");
    expect(parts.js).toContain("trace('#s2-curve'");
    expect(parts.js).toContain('"id":"s2-curve"');
  });

  it('lays the board out on fixed places and times each move inside its step', () => {
    const parts = compileBoard(
      BOARD,
      scene2,
      scene2.steps.map((s) => s.say),
    );
    expect(parts.html).toContain('<div class="bd-pin" id="s2-pin"');
    expect(parts.html).toContain('<div class="bd-row" id="s2-r2" data-from="s2-r1"');
    // A step with no caption of its own shows what is said.
    expect(parts.html).toContain(`<p class="cap" id="s2-cap2">${scene2.steps[1].say}</p>`);
    expect(parts.html).toContain('<span class="ctex" data-tex="\\teal{(x-1)}"></span> <b>zero</b>');
    expect(parts.js).toContain("write('#s2-r1'");
    expect(parts.js).toContain("strike('#s2-r1 .wk-b'");
    expect(parts.js).toContain("transform('#s2-r2'");
    expect(parts.js).toContain("mark('#s2-r3 .wk-a'");
    const times = [...parts.js.matchAll(/'#s2-r[123][^']*', ([\d.]+)\)/g)].map((m) => Number(m[1]));
    const step2 = scene2.steps[1];
    expect(times.slice(0, 3).every((t) => t >= step2.start && t < step2.end)).toBe(true);
    expect(times[0] < times[1] && times[1] < times[2]).toBe(true);
  });

  it('holds back a piece until it is revealed', () => {
    const board = structuredClone(BOARD);
    board.steps[2].do = ['write r3', 'reveal r3.a'];
    expect(problemsOf(board)).toEqual([]);
    const parts = compileBoard(board, scene2);
    expect(parts.js).toContain("holdBack('#s2-r3 .wk-a');");
    expect(parts.js).toContain("reveal('#s2-r3 .wk-a'");
    board.steps[2].do = ['write r3', 'reveal r3.zz'];
    expect(problemsOf(board).join('\n')).toMatch(/r3 has no piece tagged/);
  });

  it('builds a dark board page whose script parses, with the colour macros', () => {
    const parts = compileBoard(BOARD, scene2);
    const html = buildPage(
      timed,
      [compileBoard({ ...BOARD, steps: BOARD.steps }, timed.scenes[0]), parts],
      {
        topic: 'Partial fractions',
        assets: CLASSROOM_ASSETS,
        theme: 'board',
      },
    );
    expect(html).toContain('<div id="root" class="board"');
    expect(html).toContain(BOARD_PALETTE.ground);
    expect(html).not.toContain('class="topic"');
    const inline = html.match(/<script>\n([\s\S]*?)<\/script>/)![1];
    expect(inline).toContain("'\\\\teal': '\\\\textcolor{#' + COLORS.tealText");
    expect(inline).toContain('function pulse(');
    expect(() => new Script(inline)).not.toThrow();
    expect(texMacros({ tealText: '#12B8A1', yellow: '#F5D65B', coral: '#EE4623' })['\\teal']).toBe(
      '\\textcolor{##12B8A1}{#1}',
    );
  });

  it('draws a maths video on the board, and sends a board back with its problems', async () => {
    const prompts: string[] = [];
    const wrong = { ...BOARD, steps: BOARD.steps.slice(0, 2) };
    let firstScene2 = true;
    const result = await generateVideo(
      { topic: 'Partial fractions' },
      {
        skill: SKILL,
        checker: {
          assets: CLASSROOM_ASSETS,
          check: async () => [],
          snapshot: async (_html, seconds) => seconds.map(() => new Uint8Array([1])),
        },
        callModel: async (system, prompt) => {
          prompts.push(prompt);
          if (prompt.includes('LAY OUT SCENE 1')) return JSON.stringify(BOARD);
          if (prompt.includes('LAY OUT SCENE 2')) {
            if (firstScene2) {
              firstScene2 = false;
              return JSON.stringify(wrong);
            }
            return JSON.stringify(BOARD);
          }
          return JSON.stringify({
            ...SCRIPT,
            colors: { teal: 'the factor (x-1)', yellow: 'the factor (x+2)' },
          });
        },
      },
      {
        scriptAttempts: 3,
        drawAttempts: 3,
        checkRounds: 1,
        lookRounds: 0,
        modelCalls: 20,
        timeMs: 60_000,
      },
    );
    expect(result.theme).toBe('board');
    expect(result.html).toContain('class="board"');
    expect(result.drawn[1].html).toContain('id="s2-r3"');
    expect(
      prompts.some(
        (p) => p.includes('LAY OUT SCENE 2') && /Problems:\n- "steps" has 2 entries/.test(p),
      ),
    ).toBe(true);
    expect(prompts.some((p) => p.includes('\\teal marks the factor (x-1)'))).toBe(true);
  });
});

describe('layout pass', () => {
  const timed = timeScript(SCRIPT);
  const inline = (html: string) =>
    html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));

  it('runs on diagrams at the end of every step, and the page still parses', () => {
    const html = buildPage(timed, [scene(1), scene(2)], {
      topic: 'Partial fractions',
      assets: CLASSROOM_ASSETS,
      theme: 'paper',
    });
    expect(html).toContain('layoutFit();');
    const call = html.match(/layoutLabelsPass\((\[.*?\])\);/);
    expect(call).not.toBeNull();
    const points = JSON.parse(call![1]) as { t: number; n: number }[];
    expect(points).toHaveLength(timed.scenes.flatMap((s) => s.steps).length);
    expect(new Set(points.map((p) => p.n))).toEqual(new Set([1, 2]));
    expect(() => new Script(inline(html))).not.toThrow();
  });

  it('leaves the board to its own layout', () => {
    const html = buildPage(timed, [scene(1), scene(2)], {
      topic: 'Partial fractions',
      assets: CLASSROOM_ASSETS,
      theme: 'board',
    });
    expect(html).not.toContain('layoutLabelsPass(');
    expect(html).not.toContain('layoutFit();');
  });
});
