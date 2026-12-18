/**
 * Visualise lesson: a worked explanation the way a tutor gives it at a
 * whiteboard. The tutor says one thing at a time, writes one move per line
 * while saying it, and stops after every step until the student taps Next.
 *
 * Like the storyboard, the model only fills in this schema. Maths is LaTeX
 * rendered with KaTeX, graphs reuse the storyboard's graph schema, and nothing
 * the model writes is run as code.
 */
import { z } from 'zod';

import { graphVisualSchema, type GraphVisual } from './storyboard';

const latex = z.string().trim().min(1).max(400);

export const boardLineSchema = z.object({
  /** One line of working, LaTeX. */
  latex,
  /** The move in a few words, written beside the line, e.g. "subtract 9 from both sides". */
  note: z.string().trim().min(1).max(80).optional(),
});

export const lessonStepSchema = z.object({
  /** Written as a sub-heading on the board when a new part begins, e.g. "Find A". */
  heading: z.string().trim().min(1).max(60).optional(),
  /** Wipe the board before this step (the question stays at the top). */
  clear: z.boolean().optional(),
  /** Exactly what the tutor says aloud: plain words, no LaTeX. */
  say: z.string().trim().min(1).max(420),
  /** The lines written on the board while saying it. */
  write: z.array(boardLineSchema).max(3).default([]),
  /** Asked before the step is shown, so the student tries the move first. */
  ask: z
    .object({
      question: z.string().trim().min(1).max(200),
      answer: z.string().trim().min(1).max(300),
    })
    .optional(),
  /** A graph drawn beside the working for this step. */
  graph: graphVisualSchema.optional(),
});

export const lessonSchema = z.object({
  title: z.string().trim().min(1).max(80),
  subtitle: z.string().trim().max(80).optional(),
  /** The worked question, LaTeX, written at the top of the board. */
  problem: latex.optional(),
  steps: z.array(lessonStepSchema).min(4).max(24),
});

export type BoardLine = z.infer<typeof boardLineSchema>;
export type LessonStep = z.infer<typeof lessonStepSchema>;
export type Lesson = z.infer<typeof lessonSchema>;
export type { GraphVisual };

/** Seconds a tutor takes to say `text` at a calm, clear pace (about 140 words a minute). */
export function speakingSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return words / 2.3 + 0.8;
}

/** Rough length of the whole lesson, pauses for the student not included. */
export function lessonSeconds(lesson: Lesson): number {
  return Math.round(
    lesson.steps.reduce(
      (sum, step) =>
        sum +
        speakingSeconds(step.say) +
        (step.ask ? speakingSeconds(step.ask.question) + speakingSeconds(step.ask.answer) : 0) +
        step.write.length * 1.2,
      0,
    ),
  );
}

/** The label a step shows in lists: its heading, else the start of what is said. */
export function stepLabel(step: LessonStep): string {
  if (step.heading) return step.heading;
  const words = step.say.split(/\s+/).slice(0, 8).join(' ');
  return words.length < step.say.length ? `${words}…` : words;
}
