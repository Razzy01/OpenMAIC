/**
 * Visualise API
 *
 * POST: plans a tutor-style whiteboard lesson for a topic or question with the
 * model the workspace assigned to the `visualise` slot (falling back like every
 * other slot), checks it, and returns it for the client's step-by-step board.
 */
import type { NextRequest } from 'next/server';

import { callLLM } from '@/lib/ai/llm';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess, modelAuthorizationResponse } from '@/lib/server/api-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { VisualiseGenerationError } from '@/lib/visualise/generate';
import { lessonSeconds, stepLabel } from '@/lib/visualise/lesson';
import { generateLesson } from '@/lib/visualise/lesson-generate';

const log = createLogger('Visualise');

export const maxDuration = 300;

interface VisualiseBody {
  topic?: unknown;
  context?: unknown;
  level?: unknown;
  language?: unknown;
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

export async function POST(req: NextRequest) {
  let topic: string | undefined;
  try {
    const body = (await req.json()) as VisualiseBody;
    topic = text(body.topic, 300);
    if (!topic) return apiError('MISSING_REQUIRED_FIELD', 400, 'topic is required');

    const { model, thinkingConfig, serverManaged, modelString } = await resolveModelFromRequest(
      req,
      body,
      'visualise',
    );

    const result = await generateLesson(
      {
        topic,
        context: text(body.context, 500),
        level: text(body.level, 80),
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

    log.info(
      `Visualised "${topic.slice(0, 60)}" with ${modelString} in ${result.attempts} attempt(s), ${result.lesson.steps.length} steps`,
    );
    return apiSuccess({
      lesson: result.lesson,
      durationSec: lessonSeconds(result.lesson),
      steps: result.lesson.steps.map((step) => ({
        heading: stepLabel(step),
        start: 0,
        duration: 0,
      })),
      attempts: result.attempts,
    });
  } catch (error) {
    const authorization = modelAuthorizationResponse(error);
    if (authorization) return authorization;
    if (error instanceof VisualiseGenerationError) {
      log.warn(`Visualise gave up on "${topic?.slice(0, 60)}": ${error.problems.join(' | ')}`);
      return apiError('GENERATION_FAILED', 422, error.message, error.problems.join('\n'));
    }
    log.error(`Visualise failed for "${topic?.slice(0, 60) ?? 'unknown'}":`, error);
    return apiError('INTERNAL_ERROR', 500, 'Failed to generate the visualisation');
  }
}
