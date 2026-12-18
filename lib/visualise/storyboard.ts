/**
 * Visualise storyboard: the plan an LLM writes for a short step-by-step
 * explainer video. The model never writes HTML or script. It fills in this
 * schema, and our own templates (`compile.ts`) turn it into a HyperFrames
 * composition, so every video keeps the Studyzi look whichever model wrote it.
 *
 * Maths is LaTeX (rendered with KaTeX). Graph curves are plain expressions in
 * `x` that our own parser evaluates (`math-expr.ts`); nothing the model writes
 * is ever run as code.
 */
import { z } from 'zod';

export const VISUAL_COLORS = ['chalk', 'teal', 'coral', 'yellow'] as const;
export type VisualColor = (typeof VISUAL_COLORS)[number];

const color = z.enum(VISUAL_COLORS);
const latex = z.string().trim().min(1).max(400);
const shortText = z.string().trim().min(1).max(140);

const equationVisual = z.object({
  kind: z.literal('equation'),
  /** One to four LaTeX lines, revealed one after another. */
  lines: z.array(latex).min(1).max(4),
  /** Index of the line to frame in yellow once all lines are shown. */
  emphasis: z.number().int().min(0).max(3).optional(),
});

const transformVisual = z.object({
  kind: z.literal('transform'),
  /** The expression before the step. */
  from: latex,
  /** The same expression after the step; it replaces `from` in place. */
  to: latex,
  /** A few words naming the move, e.g. "common denominator". */
  note: shortText.optional(),
});

const graphCurve = z.object({
  /** An expression in x, e.g. "(5*x-1)/((x+1)*(x-2))". */
  expr: z.string().trim().min(1).max(160),
  color: color.default('chalk'),
  /** LaTeX label drawn near the curve. */
  label: latex.optional(),
});

export const graphVisualSchema = z.object({
  kind: z.literal('graph'),
  xRange: z.tuple([z.number(), z.number()]),
  yRange: z.tuple([z.number(), z.number()]),
  curves: z.array(graphCurve).min(1).max(4),
  /** Vertical dashed lines, e.g. asymptotes. */
  verticals: z
    .array(z.object({ x: z.number(), color: color.default('chalk'), label: latex.optional() }))
    .max(4)
    .optional(),
  points: z
    .array(z.object({ x: z.number(), y: z.number(), label: latex.optional() }))
    .max(6)
    .optional(),
});

const stepsColumn = z.object({
  /** Short tag above the column, e.g. "put x = 2". */
  tag: shortText,
  color: color.default('teal'),
  lines: z.array(latex).min(1).max(5),
  /** The column's result, boxed in yellow. */
  answer: latex.optional(),
});

const stepsVisual = z.object({
  kind: z.literal('steps'),
  /** An optional line shown above the columns, e.g. the identity being used. */
  lead: latex.optional(),
  columns: z.array(stepsColumn).min(1).max(2),
});

const resultVisual = z.object({
  kind: z.literal('result'),
  latex,
  /** Plain-text takeaway under the result. */
  caption: shortText.optional(),
});

const bulletsVisual = z.object({
  kind: z.literal('bullets'),
  items: z.array(shortText).min(1).max(5),
});

export const visualSchema = z.discriminatedUnion('kind', [
  equationVisual,
  transformVisual,
  graphVisualSchema,
  stepsVisual,
  resultVisual,
  bulletsVisual,
]);

export const storyStepSchema = z.object({
  /** On-screen heading for the step. */
  heading: z.string().trim().min(1).max(80),
  /** One or two sentences a teacher would say; shown as a caption. */
  narration: z.string().trim().min(1).max(360),
  visual: visualSchema,
});

export const storyboardSchema = z.object({
  title: z.string().trim().min(1).max(80),
  /** e.g. "A-level Pure Mathematics". */
  subtitle: z.string().trim().max(80).optional(),
  steps: z.array(storyStepSchema).min(3).max(10),
});

export type Visual = z.infer<typeof visualSchema>;
export type StoryStep = z.infer<typeof storyStepSchema>;
export type Storyboard = z.infer<typeof storyboardSchema>;
export type GraphVisual = z.infer<typeof graphVisualSchema>;
export type StepsVisual = z.infer<typeof stepsVisual>;
