/**
 * Ask the model for a tutor lesson, check it, and send problems back for a
 * fix, the same loop the storyboard uses. Also the "I'm lost here" follow-up:
 * one step explained again, more simply.
 */
import { z } from 'zod';

import type { CallModel } from './generate';
import { VisualiseGenerationError } from './generate';
import { boardLineSchema, lessonSchema, type BoardLine, type Lesson } from './lesson';
import { LESSON_SYSTEM_PROMPT, lessonRepairPrompt, lessonUserPrompt } from './lesson-prompt';
import type { VisualiseRequest } from './prompt';
import { checkLatex, checkVisual, extractJson } from './validate';

export type LessonValidation = { ok: true; lesson: Lesson } | { ok: false; problems: string[] };

/** LaTeX or symbols in what the voice reads would be spoken as gibberish. */
const SPOKEN_MARKUP = /\\[a-zA-Z]+|[{}^_$]/;

export function validateLesson(raw: unknown): LessonValidation {
  const parsed = lessonSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues
        .slice(0, 12)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    };
  }
  const lesson = parsed.data;
  const problems: string[] = [];
  if (lesson.problem) checkLatex(lesson.problem, 'problem', problems);
  lesson.steps.forEach((step, i) => {
    const where = `steps[${i}]`;
    step.write.forEach((line, j) => checkLatex(line.latex, `${where}.write[${j}].latex`, problems));
    if (step.graph) checkVisual({ kind: 'graph', ...step.graph }, `${where}.graph`, problems);
    if (SPOKEN_MARKUP.test(step.say)) {
      problems.push(
        `${where}.say is read aloud, so it must be plain words without LaTeX or symbols (say "x squared", not "x^2")`,
      );
    }
  });
  if (!lesson.steps.some((step) => step.write.length > 0)) {
    problems.push('No step writes anything on the board; write the working line by line');
  }
  return problems.length ? { ok: false, problems: problems.slice(0, 12) } : { ok: true, lesson };
}

export interface LessonResult {
  lesson: Lesson;
  attempts: number;
}

export async function generateLesson(
  request: VisualiseRequest,
  callModel: CallModel,
  maxAttempts = 3,
): Promise<LessonResult> {
  let prompt = lessonUserPrompt(request);
  let problems: string[] = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const reply = await callModel(LESSON_SYSTEM_PROMPT, prompt);
    let raw: unknown;
    try {
      raw = extractJson(reply);
    } catch (error) {
      problems = [
        `The reply was not valid JSON (${error instanceof Error ? error.message : String(error)})`,
      ];
      prompt = lessonRepairPrompt(request, reply, problems);
      continue;
    }
    const checked = validateLesson(raw);
    if (checked.ok) return { lesson: checked.lesson, attempts: attempt };
    problems = checked.problems;
    prompt = lessonRepairPrompt(request, reply, problems);
  }
  throw new VisualiseGenerationError(
    `The model could not produce a valid lesson in ${maxAttempts} attempts`,
    problems,
  );
}

// ── "I'm lost here" ──────────────────────────────────────────────────────────

export interface ExplainRequest {
  lessonTitle: string;
  problem?: string;
  /** The board so far, LaTeX lines. */
  board: string[];
  /** What the tutor said at the step the student is stuck on. */
  said: string;
  /** The lines written at that step. */
  written: string[];
  /** The student's own words, if they typed what confuses them. */
  question?: string;
  language?: string;
}

export const explanationSchema = z.object({
  say: z.string().trim().min(1).max(700),
  write: z.array(boardLineSchema).max(4).default([]),
});
export type Explanation = { say: string; write: BoardLine[] };

const EXPLAIN_SYSTEM_PROMPT = `You are a patient one-to-one tutor. Your student got lost at one step of a worked solution on the whiteboard. Explain that one step again, more simply and from a different angle: smaller moves, plainer words, a tiny numeric example or an everyday comparison if it helps. Do not move on to later steps.

Reply with ONE JSON object (no prose, no code fence):
{ "say": string,                                   // what you say aloud: plain words, NO LaTeX or symbols, 2 to 5 short sentences
  "write": { "latex": string, "note"?: string }[]  // 0 to 4 extra board lines that break the step into smaller moves; LaTeX without $; note = the move in a few words
}
Every line must be mathematically correct. Use the requested language for "say" and notes.`;

function explainUserPrompt(request: ExplainRequest): string {
  const lines = [`Lesson: ${request.lessonTitle}`];
  if (request.problem) lines.push(`Question on the board: ${request.problem}`);
  if (request.board.length) lines.push(`Board so far:\n${request.board.join('\n')}`);
  lines.push(`At the step the student is stuck on, you said: "${request.said}"`);
  if (request.written.length) lines.push(`and wrote:\n${request.written.join('\n')}`);
  if (request.question) {
    lines.push('What the student says confuses them (their words, between the markers):');
    lines.push('<<<', request.question, '>>>');
  }
  lines.push(`Language: ${request.language || 'en'}`);
  lines.push('Reply with the JSON only.');
  return lines.join('\n');
}

export async function explainStep(
  request: ExplainRequest,
  callModel: CallModel,
  maxAttempts = 2,
): Promise<Explanation> {
  let prompt = explainUserPrompt(request);
  let problems: string[] = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const reply = await callModel(EXPLAIN_SYSTEM_PROMPT, prompt);
    problems = [];
    try {
      const parsed = explanationSchema.safeParse(extractJson(reply));
      if (!parsed.success) {
        problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
      } else {
        parsed.data.write.forEach((line, j) => checkLatex(line.latex, `write[${j}]`, problems));
        if (SPOKEN_MARKUP.test(parsed.data.say)) {
          problems.push('"say" is read aloud: plain words only, no LaTeX or symbols');
        }
        if (!problems.length) return parsed.data;
      }
    } catch (error) {
      problems = [`Not valid JSON (${error instanceof Error ? error.message : String(error)})`];
    }
    prompt = `${explainUserPrompt(request)}\n\nYour previous reply had these problems:\n${problems
      .map((p) => `- ${p}`)
      .join('\n')}\nPrevious reply:\n${reply.slice(0, 4000)}\nReply with the corrected JSON only.`;
  }
  throw new VisualiseGenerationError('The model could not explain the step', problems);
}
