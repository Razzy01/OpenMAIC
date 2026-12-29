import { describe, expect, it } from 'vitest';

import { compileStoryboard, curvePath } from '@/lib/visualise/compile';
import { PARTIAL_FRACTIONS_EXAMPLE } from '@/lib/visualise/example';
import { generateVisualisation, VisualiseGenerationError } from '@/lib/visualise/generate';
import { normaliseVisualLatex } from '@/lib/visualise/latex';
import { MathExprError, parseMathExpr } from '@/lib/visualise/math-expr';
import type { Storyboard } from '@/lib/visualise/storyboard';
import { extractJson, validateStoryboard } from '@/lib/visualise/validate';

const clone = (s: Storyboard): Storyboard => JSON.parse(JSON.stringify(s));

describe('parseMathExpr', () => {
  it('evaluates operators, precedence and powers', () => {
    expect(parseMathExpr('2+3*x')(4)).toBe(14);
    expect(parseMathExpr('x^2-4*x+3')(1)).toBe(0);
    expect(parseMathExpr('-x^2')(3)).toBe(-9);
    expect(parseMathExpr('2^3^2')(0)).toBe(512);
    expect(parseMathExpr('x**2')(5)).toBe(25);
  });

  it('accepts implicit multiplication, functions, constants and abs bars', () => {
    expect(parseMathExpr('2x')(3)).toBe(6);
    expect(parseMathExpr('3(x+1)')(1)).toBe(6);
    expect(parseMathExpr('x(x-1)')(3)).toBe(6);
    expect(parseMathExpr('sin(pi/2)')(0)).toBeCloseTo(1);
    expect(parseMathExpr('ln(e)')(0)).toBeCloseTo(1);
    expect(parseMathExpr('|x-5|')(2)).toBe(3);
    expect(parseMathExpr('(5*x-1)/((x+1)*(x-2))')(0)).toBeCloseTo(0.5);
  });

  it('rejects anything that is not maths in x', () => {
    for (const bad of ['alert(1)', 'x;y', 'constructor', 'sin x', '2+', '(x', 'y+1', 'x[0]']) {
      expect(() => parseMathExpr(bad), bad).toThrow(MathExprError);
    }
  });
});

describe('validateStoryboard', () => {
  it('accepts the worked example', () => {
    const result = validateStoryboard(PARTIAL_FRACTIONS_EXAMPLE);
    expect(result.ok).toBe(true);
  });

  it('reports LaTeX that does not render, with where it is', () => {
    const s = clone(PARTIAL_FRACTIONS_EXAMPLE);
    s.steps[1].visual = { kind: 'equation', lines: ['\\frac{1}{'] };
    const result = validateStoryboard(s);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]).toContain('steps[1].visual.lines[0]');
  });

  it('reports curve expressions it cannot parse and curves off screen', () => {
    const s = clone(PARTIAL_FRACTIONS_EXAMPLE);
    s.steps[3].visual = {
      kind: 'graph',
      xRange: [-2, 2],
      yRange: [-1, 1],
      curves: [
        { expr: 'Math.sin(x)', color: 'chalk' },
        { expr: 'x+100', color: 'teal' },
      ],
    };
    const result = validateStoryboard(s);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((p) => p.includes('curves[0].expr'))).toBe(true);
      expect(result.problems.some((p) => p.includes('curves[1]') && p.includes('window'))).toBe(
        true,
      );
    }
  });

  it('reports schema problems by path', () => {
    const result = validateStoryboard({ title: 'x', steps: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]).toMatch(/^steps/);
  });
});

describe('normaliseVisualLatex', () => {
  it('sets a plain phrase as text but leaves maths alone', () => {
    expect(normaliseVisualLatex('line of symmetry')).toBe('\\text{line of symmetry}');
    expect(normaliseVisualLatex('x = -3')).toBe('x = -3');
    expect(normaliseVisualLatex('\\text{max} = 4')).toBe('\\text{max} = 4');
    expect(normaliseVisualLatex('sin x')).toBe('sin x');
  });
});

describe('extractJson', () => {
  it('reads JSON wrapped in prose or a code fence', () => {
    expect(extractJson('Here you go:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('sure {"a":{"b":2}} done')).toEqual({ a: { b: 2 } });
    expect(() => extractJson('no json here')).toThrow();
  });

  it('repairs LaTeX whose backslashes were not escaped', () => {
    expect(
      extractJson(
        String.raw`{"a":"$\log 20\approx1.3$ and \frac{1}{2}\times\beta \neq 0, x \ne 1"}`,
      ),
    ).toEqual({ a: String.raw`$\log 20\approx1.3$ and \frac{1}{2}\times\beta \neq 0, x \ne 1` });
  });

  it('leaves correct escapes alone', () => {
    const value = {
      a: 'He said "hi"\n\nbut\nnever\ne^x\r\n\tnext',
      b: String.raw`\begin{cases}x \\ y\end{cases} \frac{1}{2} \neq`,
      c: '\u00e9/',
    };
    expect(extractJson(JSON.stringify(value))).toEqual({
      ...value,
      a: 'He said "hi"\n\nbut\nnever\ne^x\r\n\\tnext',
    });
    expect(extractJson(String.raw`{"c":"\u00e9\/"}`)).toEqual({ c: 'é/' });
  });
});

describe('compileStoryboard', () => {
  const compiled = compileStoryboard(PARTIAL_FRACTIONS_EXAMPLE);

  it('emits one HyperFrames composition with a clip per step', () => {
    expect(compiled.html).toContain('data-composition-id="main"');
    expect(compiled.html).toContain(`data-duration="${compiled.durationSec}"`);
    expect(compiled.html.match(/class="clip scene"/g)).toHaveLength(
      PARTIAL_FRACTIONS_EXAMPLE.steps.length,
    );
    expect(compiled.html).toContain('window.__timelines.main = tl');
    expect(compiled.html).not.toMatch(/Math\.random|Date\.now|repeat:\s*-1/);
  });

  it('lays the steps end to end and gives each one time to read', () => {
    let cursor = 0;
    for (const step of compiled.steps) {
      expect(step.start).toBeCloseTo(cursor, 1);
      expect(step.duration).toBeGreaterThanOrEqual(6);
      cursor += step.duration;
    }
    expect(compiled.durationSec).toBeCloseTo(cursor, 1);
  });

  it('escapes model text, so it can never become markup', () => {
    const s = clone(PARTIAL_FRACTIONS_EXAMPLE);
    s.steps[0].heading = '<img src=x onerror=alert(1)>';
    s.steps[0].narration = '</p><script>alert(1)</script>';
    const html = compileStoryboard(s).html;
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('breaks a curve at its asymptote instead of drawing a vertical line', () => {
    const px = (x: number) => x * 100;
    const py = (y: number) => -y * 10;
    const d = curvePath(parseMathExpr('1/(x-1)'), [-2, 3], [-10, 10], px, py);
    expect(d.match(/M/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe('generateVisualisation', () => {
  it('sends problems back to the model and returns the fixed storyboard', async () => {
    const broken = clone(PARTIAL_FRACTIONS_EXAMPLE);
    broken.steps[0].visual = { kind: 'equation', lines: ['\\frac{1}{'] };
    const replies = [JSON.stringify(broken), JSON.stringify(PARTIAL_FRACTIONS_EXAMPLE)];
    const prompts: string[] = [];
    const result = await generateVisualisation({ topic: 'partial fractions' }, async (_s, p) => {
      prompts.push(p);
      return replies.shift()!;
    });
    expect(result.attempts).toBe(2);
    expect(prompts[1]).toContain('steps[0].visual.lines[0]');
    expect(result.compiled.html).toContain('data-composition-id="main"');
  });

  it('gives up after the last attempt with the remaining problems', async () => {
    await expect(
      generateVisualisation({ topic: 'x' }, async () => 'not json', 2),
    ).rejects.toBeInstanceOf(VisualiseGenerationError);
  });
});
