/**
 * The script of a Visualise video: a few scenes, each one picture that grows,
 * and the timing of every step. The voice is the clock: a step lasts as long
 * as its spoken line (measured from the voice clip when there is one), plus a
 * short hold.
 */
import { z } from 'zod';

/**
 * How long each kind of video may be. Worked maths shows every line of working
 * as its own step, so it gets more scenes and steps (about three minutes);
 * a diagram explainer stays short.
 */
export const LIMITS = {
  diagram: { scenes: [2, 3], stepsPerScene: [2, 4], steps: [6, 10], seconds: 90 },
  maths: { scenes: [2, 6], stepsPerScene: [2, 8], steps: [6, 24], seconds: 210 },
} as const;

const stepSchema = z.object({
  say: z.string().trim().min(1).max(400),
  show: z.string().trim().min(1).max(600),
});

const sceneSchema = z.object({
  title: z.string().trim().min(1).max(80),
  picture: z.string().trim().min(1).max(800),
  steps: z.array(stepSchema).min(2).max(8),
});

export const videoScriptSchema = z.object({
  title: z.string().trim().min(1).max(120),
  idea: z.string().trim().min(1).max(400),
  kind: z.enum(['diagram', 'maths']),
  /** Worked maths: what teal and yellow mark in every scene, e.g. "(x-1)" and "(x+2)". */
  colors: z
    .object({
      teal: z.string().trim().max(80).optional(),
      yellow: z.string().trim().max(80).optional(),
    })
    .optional(),
  scenes: z.array(sceneSchema).min(2).max(6),
});

export type VideoScript = z.infer<typeof videoScriptSchema>;
export type ScriptStep = z.infer<typeof stepSchema>;

export interface TimedStep extends ScriptStep {
  /** 1-based number of the step in the whole video. */
  n: number;
  start: number;
  end: number;
}

export interface TimedScene {
  /** 1-based scene number; ids in the scene start with `s{n}-`. */
  n: number;
  title: string;
  picture: string;
  start: number;
  end: number;
  steps: TimedStep[];
}

export interface TimedScript {
  scenes: TimedScene[];
  /** Whole seconds. */
  total: number;
}

const SYMBOLS = /[\\^_{}$]/;

/**
 * How many lines of working a step's "show" writes: the parts separated by
 * ";" or "then" that hold an equation. "Let x = 1" names a choice, not a line.
 */
export const newLines = (show: string) =>
  show.split(/;|\bthen\b/i).filter((part) => /=/.test(part) && !/\blet\b/i.test(part)).length;
export const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

export type ScriptValidation =
  | { ok: true; script: VideoScript }
  | { ok: false; problems: string[] };

export function validateScript(raw: unknown): ScriptValidation {
  const parsed = videoScriptSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues
        .slice(0, 12)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    };
  }
  const script = parsed.data;
  const problems: string[] = [];
  const limits = LIMITS[script.kind];
  const steps = script.scenes.flatMap((scene) => scene.steps);
  if (script.scenes.length < limits.scenes[0] || script.scenes.length > limits.scenes[1]) {
    problems.push(
      `there are ${script.scenes.length} scenes; a ${script.kind} video has ${limits.scenes[0]} to ${limits.scenes[1]}`,
    );
  }
  script.scenes.forEach((scene, i) => {
    if (scene.steps.length > limits.stepsPerScene[1]) {
      problems.push(
        `scene ${i + 1} has ${scene.steps.length} steps; at most ${limits.stepsPerScene[1]} per scene`,
      );
    }
  });
  if (steps.length < limits.steps[0] || steps.length > limits.steps[1]) {
    problems.push(
      `there are ${steps.length} steps; a ${script.kind} video has ${limits.steps[0]} to ${limits.steps[1]} in all`,
    );
  }
  steps.forEach((step, i) => {
    if (SYMBOLS.test(step.say)) {
      problems.push(`step ${i + 1} "say" is read aloud: write symbols as words, no LaTeX`);
    }
    const words = countWords(step.say);
    // The prompt asks for 12-24 words; only a clearly long line is sent back.
    // Maths read aloud is wordy ("x squared minus five x"), so it gets more room.
    const most = script.kind === 'maths' ? 40 : 34;
    if (words > most)
      problems.push(
        `step ${i + 1} "say" has ${words} words; keep it to about 24 (split it over two steps if needed)`,
      );
    if (script.kind === 'maths' && newLines(step.show) > 2) {
      problems.push(
        `step ${i + 1} shows more than two new lines of working ("${step.show.slice(0, 80)}"); split it over more steps`,
      );
    }
  });
  return problems.length ? { ok: false, problems } : { ok: true, script };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Speaking time when there is no voice clip to measure: about 2.3 words a second. */
export const estimateSpeechSeconds = (say: string) => countWords(say) / 2.3 + 0.8;

/** Hold after each spoken line, and the breath at a scene change. */
const STEP_HOLD = 1.2;
const SCENE_BREATH = 0.8;
const LEAD_IN = 0.6;
const TAIL = 1.5;

/**
 * Absolute timings for every scene and step. `speechSeconds[i]` is the measured
 * length of step i's voice clip (in script order); missing entries are estimated.
 */
export function timeScript(script: VideoScript, speechSeconds: number[] = []): TimedScript {
  let t = LEAD_IN;
  let n = 0;
  const scenes: TimedScene[] = script.scenes.map((scene, si) => {
    if (si > 0) t += SCENE_BREATH;
    const start = r1(si === 0 ? 0 : t - SCENE_BREATH);
    const steps = scene.steps.map((step) => {
      const measured = speechSeconds[n];
      const speech = measured && measured > 0 ? measured : estimateSpeechSeconds(step.say);
      const duration = speech + STEP_HOLD;
      const timed: TimedStep = { n: ++n, ...step, start: r1(t), end: r1(t + duration) };
      t += duration;
      return timed;
    });
    return { n: si + 1, title: scene.title, picture: scene.picture, start, end: 0, steps };
  });
  scenes.forEach((scene, i) => {
    scene.end = i + 1 < scenes.length ? scenes[i + 1].start : r1(t + TAIL);
  });
  return { scenes, total: Math.ceil(t + TAIL) };
}
