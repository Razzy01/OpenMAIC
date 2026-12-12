/**
 * Visualise "I'm lost here"
 *
 * POST: explains one step of a Visualise lesson again, more simply, with the
 * model of the `visualise` slot.
 */
import type { NextRequest } from 'next/server';

import { callLLM } from '@/lib/ai/llm';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess, modelAuthorizationResponse } from '@/lib/server/api-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { VisualiseGenerationError } from '@/lib/visualise/generate';
import { explainStep } from '@/lib/visualise/lesson-generate';

const log = createLogger('VisualiseExplain');

export const maxDuration = 120;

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
    const body = (await req.json()) as Record<string, unknown>;
    const lessonTitle = text(body.lessonTitle, 120);
    const said = text(body.said, 600);
    if (!lessonTitle || !said) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'lessonTitle and said are required');
    }

    const { model, thinkingConfig, serverManaged } = await resolveModelFromRequest(
      req,
      body,
      'visualise',
    );

    const explanation = await explainStep(
      {
        lessonTitle,
        problem: text(body.problem, 400),
        board: lines(body.board, 24),
        said,
        written: lines(body.written, 4),
        question: text(body.question, 300),
        language: text(body.language, 20),
      },
      async (system, prompt) => {
        const reply = await callLLM(
          { model, system, prompt, abortSignal: req.signal },
          'visualise',
          undefined,
          thinkingConfig,
          { serverManaged },
        );
        return reply.text;
      },
    );
    return apiSuccess({ explanation });
  } catch (error) {
    const authorization = modelAuthorizationResponse(error);
    if (authorization) return authorization;
    if (error instanceof VisualiseGenerationError) {
      log.warn(`Explain gave up: ${error.problems.join(' | ')}`);
      return apiError('GENERATION_FAILED', 422, error.message);
    }
    log.error('Explain failed:', error);
    return apiError('INTERNAL_ERROR', 500, 'Failed to explain the step');
  }
}
