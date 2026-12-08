import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';

import { parseFindings, sceneFindings, type Finding } from '@/lib/visualise/video/findings';
import { generateVideo, type VideoChecker, type VideoLimits } from '@/lib/visualise/video/generate';
import { buildPage, CLASSROOM_ASSETS, type SceneParts } from '@/lib/visualise/video/page';
import { timeScript, validateScript, type VideoScript } from '@/lib/visualise/video/script';
import { parseVisualiseSkill } from '@/lib/visualise/video/skill';
import { staticProblems, syntaxProblem } from '@/lib/visualise/video/static-check';

const SKILL = parseVisualiseSkill(readFileSync(path.join(process.cwd(), 'skills/visualise/SKILL.md'), 'utf8'));

const SCRIPT: VideoScript = {
  title: 'Partial fractions',
  idea: 'A fraction with two linear factors splits into two simpler fractions.',
  kind: 'maths',
  scenes: [
    {
      title: 'Set up the identity',
      picture: 'The fraction on the left, two unknown fractions on the right.',
      steps: [
        { say: 'We want to split this fraction into two simpler fractions with the same bottoms.', show: 'the fraction' },
        { say: 'We write it as A over x minus one plus B over x plus two.', show: 'the identity' },
        { say: 'This is an identity, so it is true for every value of x.', show: 'identity sign' },
      ],
    },
    {
      title: 'Find A and B',
      picture: 'The identity multiplied out.',
      steps: [
        { say: 'Multiply both sides by the bottom to clear every fraction at once.', show: 'multiplied out' },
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
    expect(() => parseVisualiseSkill('---\nname: x\n---\n## Script\nrules')).toThrow(/Planning|planning/);
  });
});

describe('video script', () => {
  it('accepts a good script and times it from the voice', () => {
    expect(validateScript(SCRIPT).ok).toBe(true);
    const estimated = timeScript(SCRIPT);
    const measured = timeScript(SCRIPT, [10, 10, 10, 10, 10, 10]);
    expect(measured.total).toBeGreaterThan(estimated.total);
    expect(measured.scenes[0].steps[1].start - measured.scenes[0].steps[0].start).toBeCloseTo(11.2, 1);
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
      expect(checked.problems.join('\n')).toMatch(/4 steps; use 6 to 10/);
      expect(checked.problems.join('\n')).toMatch(/step 1 "say"/);
    }
  });
});

describe('page and static checks', () => {
  const timed = timeScript(SCRIPT);

  it('builds a page whose script parses and loads no CDN', () => {
    const html = buildPage(timed, [scene(1), scene(2)], { topic: 'Partial fractions', assets: CLASSROOM_ASSETS });
    expect(html).toContain('/vendor/gsap.min.js');
    expect(html).not.toMatch(/cdn\.|https?:\/\//);
    expect(html).toContain('data-duration="' + timed.total + '"');
    const inline = html.match(/<script>\n([\s\S]*?)<\/script>/)![1];
    expect(() => new Script(inline)).not.toThrow();
  });

  it('lets a scene reuse our names but reports broken code with its line', () => {
    expect(syntaxProblem('const S = 1;\nappear("#s1-a", S, "fade");')).toBe('');
    expect(syntaxProblem("appear('#s1-a', S[0]);\nappear('#s1-b', S[1] 'fade');")).toMatch(/line 2: appear\('#s1-b'/);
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
        { code: 'content_overlap', severity: 'error', message: 'Two text blocks overlap', selector: '#s2-eq', time: 30 },
        { code: 'composition_file_too_large', severity: 'warning', message: 'big file' },
        { code: 'contrast_aa_failure', severity: 'warning', message: 'low contrast', time: 2 },
      ],
    });
    const findings = parseFindings(raw);
    expect(findings.map((f) => f.code)).toEqual(['content_overlap', 'contrast_aa_failure']);
    expect(sceneFindings(findings, timed.scenes[1], scene(2))[0]).toMatch(/s2-eq \("\\frac\{A\}\{x-1\}"\)/);
    expect(sceneFindings(findings, timed.scenes[0], scene(1))).toEqual([expect.stringMatching(/contrast/)]);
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
    const findings = parseFindings(JSON.stringify([piece('y', 340), piece('=', 402), piece('5', 847)]));
    const lines = sceneFindings(findings, timed.scenes[0], scene(1));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Text: "y" "=" "5".');
    expect(lines[0]).toContain('Around x 340..887, y 341..432.');
  });
});

describe('generateVideo', () => {
  const limits: VideoLimits = { scriptAttempts: 3, drawAttempts: 3, checkRounds: 3, lookRounds: 1, modelCalls: 20, timeMs: 60_000 };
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
    const bad = structuredClone(SCRIPT);
    bad.scenes[0].steps[0].say = 'We split \\frac{1}{2}.';
    const fixed = { ...scene(2), css: '#s2-eq { position: absolute; left: 900px; top: 600px; }' };
    const prompts: string[] = [];
    const replies = [JSON.stringify(bad), JSON.stringify(SCRIPT), blocks(scene(1)), blocks(scene(2)), blocks(fixed)];
    const checker = fakeChecker([[overlap], []]);
    const result = await generateVideo(
      { topic: 'Partial fractions', level: 'A-level maths' },
      {
        skill: SKILL,
        checker,
        callModel: async (_system, prompt) => {
          prompts.push(prompt);
          // Scenes are drawn in parallel: answer each by the scene it asks for.
          if (prompt.includes('DRAW SCENE 2') && prompt.includes('HyperFrames check found')) return blocks(fixed);
          if (prompt.includes('DRAW SCENE 1')) return blocks(scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(scene(2));
          return replies.shift()!;
        },
        measureSpeech: async () => 5,
      },
      limits,
    );
    expect(prompts[1]).toMatch(/Problems:\n- step 1 "say"/);
    expect(prompts.some((p) => p.includes('HyperFrames check found') && p.includes('DRAW SCENE 2'))).toBe(true);
    expect(prompts.some((p) => p.includes('HyperFrames check found') && p.includes('DRAW SCENE 1'))).toBe(false);
    expect(result.errors).toBe(0);
    expect(result.drawn[1].css).toContain('left: 900px');
    expect(result.html).toContain('/vendor/gsap.min.js');
    expect(result.timed.scenes[0].steps[1].start - result.timed.scenes[0].steps[0].start).toBeCloseTo(6.2, 1);
    expect(result.modelCalls).toBe(5);
  });

  it('never swaps in a fix with broken code, and keeps the best checked version', async () => {
    const checker = fakeChecker([[overlap], [overlap, overlap]]);
    const result = await generateVideo(
      { topic: 'Partial fractions' },
      {
        skill: SKILL,
        checker,
        callModel: async (_system, prompt) => {
          if (prompt.includes('HyperFrames check found')) return blocks({ ...scene(2), js: 'appear(' });
          if (prompt.includes('DRAW SCENE 1')) return blocks(scene(1));
          if (prompt.includes('DRAW SCENE 2')) return blocks(scene(2));
          return JSON.stringify(SCRIPT);
        },
      },
      { ...limits, checkRounds: 2 },
    );
    expect(result.drawn[1].js.trim()).toBe(scene(2).js);
    expect(result.errors).toBe(1);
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
          return JSON.stringify(SCRIPT);
        },
        lookModel: async (_system, prompt, images) => {
          looked.push(images.length);
          return blocks(prompt.includes('DRAW SCENE 1') ? { ...scene(1), css: '#s1-eq { left: 1px; }' } : scene(2));
        },
      },
      limits,
    );
    expect(looked).toEqual([3, 3]);
    expect(result.errors).toBe(0);
    expect(result.drawn[0].css).not.toContain('left: 1px');
  });
});
