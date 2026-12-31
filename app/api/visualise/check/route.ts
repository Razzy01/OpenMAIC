/**
 * Visualise "Your turn": marks a student's reply to a lesson's question.
 *
 * POST { lessonTitle, question, expected, reply, board?, language? }
 * → { correct, feedback }. A reply that plainly matches the expected answer
 * is marked here without the model; anything else goes to the model of the
 * `visualise` slot, which also writes a hint aimed at the slip.
 */
import type { NextRequest } from 'next/server';

import { callLLM } from '@/lib/ai/llm';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess, modelAuthorizationResponse } from '@/lib/server/api-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { markAnswer, quickCheck } from '@/lib/visualise/answer-check';
import { VisualiseGenerationError } from '@/lib/visualise/generate';

const log = createLogger('VisualiseCheck');

export const maxDuration = 60;

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function lines(value: unknown, maxLines: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((line) => text(line, 400))
    .filter((line): line is string => !!line)
    .slice(-maxLines);
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const lessonTitle = text(body?.lessonTitle, 120);
    const question = text(body?.question, 300);
    const expected = text(body?.expected, 300);
    const reply = text(body?.reply, 300);
    if (!lessonTitle || !question || !expected || !reply) {
      return apiError(
        'MISSING_REQUIRED_FIELD',
        400,
        'lessonTitle, question, expected and reply are required',
      );
    }

    if (quickCheck(reply, expected) === 'right') {
      return apiSuccess({ correct: true, feedback: null, quick: true });
    }

    const { model, thinkingConfig, serverManaged } = await resolveModelFromRequest(
      req,
      'visualise',
    );
    const mark = await markAnswer(
      {
        lessonTitle,
        question,
        expected,
        reply,
        board: lines(body?.board, 24),
        language: text(body?.language, 20),
      },
      async (system, prompt) => {
        const answer = await callLLM(
          { model, system, prompt, abortSignal: req.signal },
          'visualise',
          undefined,
          thinkingConfig,
          { serverManaged },
        );
        return answer.text;
      },
    );
    return apiSuccess({ ...mark, quick: false });
  } catch (error) {
    const authorization = modelAuthorizationResponse(error);
    if (authorization) return authorization;
    if (error instanceof VisualiseGenerationError) {
      log.warn(`Check gave up: ${error.problems.join(' | ')}`);
      return apiError('GENERATION_FAILED', 422, error.message);
    }
    log.error('Check failed:', error);
    return apiError('INTERNAL_ERROR', 500, 'Failed to check the answer');
  }
}
