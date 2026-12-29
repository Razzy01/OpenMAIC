/**
 * Turn a model's raw reply into a checked {@link Storyboard}, or a list of
 * problems worded so the same model can fix them on the next try.
 */
import { renderVisualLatex } from './latex';
import { MathExprError, parseMathExpr } from './math-expr';
import { storyboardSchema, type Storyboard, type Visual } from './storyboard';

export type ValidationResult =
  | { ok: true; storyboard: Storyboard }
  | { ok: false; problems: string[] };

/** LaTeX commands that start like JSON's "\n"; a real line break never reads this way. */
const NEWLINE_LOOKALIKE = /^n(?:eq|abla|otin)(?![a-z])|^ne(?=\s*[-\d\\{])/;

/**
 * Double the backslash of LaTeX a model forgot to escape inside JSON. "\log" is
 * invalid JSON, and "\frac" or "\times" silently turn into a control character
 * and "rac" or "imes". Escaped LaTeX, quotes and line breaks are left alone.
 */
export function escapeLooseLatex(json: string): string {
  return json.replace(/\\(?:\\|u[0-9a-fA-F]{4}|["/]|)/g, (match, at: number) => {
    if (match !== '\\') return match;
    const rest = json.slice(at + 1, at + 12);
    if (/^[bfrt](?![a-zA-Z])/.test(rest)) return match;
    if (rest.startsWith('n') && !NEWLINE_LOOKALIKE.test(rest)) return match;
    return '\\\\';
  });
}

/** Pull the first JSON object out of a reply that may carry prose or a code fence. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON object found in the reply');
  return JSON.parse(escapeLooseLatex(body.slice(start, end + 1)));
}

export function checkLatex(source: string, where: string, problems: string[]) {
  try {
    renderVisualLatex(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    problems.push(`${where}: LaTeX "${source}" does not render (${message})`);
  }
}

/** Share of sample points where the curve is finite and inside the window. */
function visibleShare(fn: (x: number) => number, x0: number, x1: number, y0: number, y1: number) {
  const n = 200;
  let inside = 0;
  for (let i = 0; i <= n; i++) {
    const y = fn(x0 + ((x1 - x0) * i) / n);
    if (Number.isFinite(y) && y >= y0 && y <= y1) inside++;
  }
  return inside / (n + 1);
}

export function checkVisual(visual: Visual, where: string, problems: string[]) {
  switch (visual.kind) {
    case 'equation':
      visual.lines.forEach((line, i) => checkLatex(line, `${where}.lines[${i}]`, problems));
      if (visual.emphasis !== undefined && visual.emphasis >= visual.lines.length) {
        problems.push(`${where}.emphasis: ${visual.emphasis} is past the last line`);
      }
      break;
    case 'transform':
      checkLatex(visual.from, `${where}.from`, problems);
      checkLatex(visual.to, `${where}.to`, problems);
      break;
    case 'result':
      checkLatex(visual.latex, `${where}.latex`, problems);
      break;
    case 'steps':
      if (visual.lead) checkLatex(visual.lead, `${where}.lead`, problems);
      visual.columns.forEach((column, c) => {
        column.lines.forEach((line, i) =>
          checkLatex(line, `${where}.columns[${c}].lines[${i}]`, problems),
        );
        if (column.answer) checkLatex(column.answer, `${where}.columns[${c}].answer`, problems);
      });
      break;
    case 'graph': {
      const [x0, x1] = visual.xRange;
      const [y0, y1] = visual.yRange;
      if (!(x1 > x0) || x1 - x0 > 1000) problems.push(`${where}.xRange must be [min, max]`);
      if (!(y1 > y0) || y1 - y0 > 1000) problems.push(`${where}.yRange must be [min, max]`);
      visual.curves.forEach((curve, i) => {
        if (curve.label) checkLatex(curve.label, `${where}.curves[${i}].label`, problems);
        try {
          const fn = parseMathExpr(curve.expr);
          if (x1 > x0 && y1 > y0 && visibleShare(fn, x0, x1, y0, y1) < 0.05) {
            problems.push(
              `${where}.curves[${i}]: "${curve.expr}" is almost never inside the window; widen yRange or xRange`,
            );
          }
        } catch (error) {
          const reason = error instanceof MathExprError ? error.message : String(error);
          problems.push(
            `${where}.curves[${i}].expr "${curve.expr}" is not a valid expression in x (${reason}). Use * / ^ and functions like sin(x), ln(x), sqrt(x)`,
          );
        }
      });
      visual.verticals?.forEach((v, i) => {
        if (v.label) checkLatex(v.label, `${where}.verticals[${i}].label`, problems);
      });
      visual.points?.forEach((p, i) => {
        if (p.label) checkLatex(p.label, `${where}.points[${i}].label`, problems);
      });
      break;
    }
    case 'bullets':
      break;
  }
}

/** Check parsed JSON against the schema, then every formula and curve in it. */
export function validateStoryboard(raw: unknown): ValidationResult {
  const parsed = storyboardSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues
        .slice(0, 12)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    };
  }
  const problems: string[] = [];
  parsed.data.steps.forEach((step, i) => checkVisual(step.visual, `steps[${i}].visual`, problems));
  return problems.length
    ? { ok: false, problems: problems.slice(0, 12) }
    : { ok: true, storyboard: parsed.data };
}
