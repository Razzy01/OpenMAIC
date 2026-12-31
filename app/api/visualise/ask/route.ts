/**
 * The Visualise tutor's conversation.
 *
 * POST { turns, onScreen?, pendingQuestion?, videosAvailable, language? }
 * → { reply, say?, action, topic?, answer? } (see `lib/visualise/tutor-chat`).
 *
 * An answer to a waiting "Your turn" question that plainly matches the
 * expected one is marked right here, without the model ({ reply: null }: the
 * page says "Correct!" itself). Talking with the tutor is free; a video or a
 * lesson it decides to make is charged where it is made.
 */
import type { NextRequest } from 'next/server';

import { callLLM } from '@/lib/ai/llm';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess, modelAuthorizationResponse } from '@/lib/server/api-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { quickCheck } from '@/lib/visualise/answer-check';
import { VisualiseGenerationError } from '@/lib/visualise/generate';
import {
  tutorReply,
  type TutorPendingQuestion,
  type TutorScreen,
  type TutorTurn,
} from '@/lib/visualise/tutor-chat';

const log = createLogger('VisualiseAsk');

export const maxDuration = 120;

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function lines(value: unknown, maxLines: number, maxLength = 400): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((line) => text(line, maxLength))
    .filter((line): line is string => !!line)
    .slice(0, maxLines);
}

function turnsFrom(value: unknown): TutorTurn[] {
  if (!Array.isArray(value)) return [];
  const turns: TutorTurn[] = [];
  for (const item of value.slice(-12)) {
    if (!item || typeof item !== 'object') continue;
    const { role, text: said } = item as Record<string, unknown>;
    const content = text(said, 1200);
    if ((role === 'student' || role === 'tutor') && content) turns.push({ role, text: content });
  }
  return turns;
}

function screenFrom(value: unknown): TutorScreen | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const title = text(raw.title, 160);
  if (!title || (raw.kind !== 'video' && raw.kind !== 'lesson')) return undefined;
  return {
    kind: raw.kind,
    title,
    topic: text(raw.topic, 300) ?? title,
    narration: lines(raw.narration, 20),
  };
}

function questionFrom(value: unknown): TutorPendingQuestion | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const question = text(raw.question, 300);
  const expected = text(raw.expected, 300);
  if (!question || !expected) return undefined;
  return { question, expected, board: lines(raw.board, 24) };
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const turns = turnsFrom(body?.turns);
    const latest = turns[turns.length - 1];
    if (!latest || latest.role !== 'student' || latest.text.length > 600) {
      return apiError(
        'MISSING_REQUIRED_FIELD',
        400,
        "turns must end with the student's message (at most 600 characters)",
      );
    }
    const pendingQuestion = questionFrom(body?.pendingQuestion);

    if (pendingQuestion && quickCheck(latest.text, pendingQuestion.expected) === 'right') {
      return apiSuccess({ reply: null, action: 'none', answer: 'right', quick: true });
    }

    const { model, thinkingConfig, serverManaged } = await resolveModelFromRequest(
      req,
      'visualise',
    );
    const reply = await tutorReply(
      {
        turns,
        onScreen: screenFrom(body?.onScreen),
        pendingQuestion,
        videosAvailable: body?.videosAvailable === true,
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
    return apiSuccess({ ...reply, quick: false });
  } catch (error) {
    const authorization = modelAuthorizationResponse(error);
    if (authorization) return authorization;
    if (error instanceof VisualiseGenerationError) {
      log.warn(`Tutor gave up: ${error.problems.join(' | ')}`);
      return apiError('GENERATION_FAILED', 422, error.message);
    }
    log.error('Tutor reply failed:', error);
    return apiError('INTERNAL_ERROR', 500, 'The tutor could not answer');
  }
}
