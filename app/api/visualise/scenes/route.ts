/**
 * Visualise scenes: "Visualise this slide" in the classroom.
 *
 * POST starts making a short explainer video for one slide, in the background
 *   (see lib/visualise/video/scene-jobs.ts), and answers at once with the job.
 *   The video uses the model the workspace assigned to the `visualise` slot.
 * GET  ?stageId= lists the student's jobs for that classroom (the progress
 *   pill, and videos that finished while they were away), and says whether
 *   videos can be made here at all (`enabled`).
 *
 * Collecting a finished scene and forgetting a job: ./[id]/route.ts.
 */
import type { NextRequest } from 'next/server';

import { callLLM } from '@/lib/ai/llm';
import { createLogger } from '@/lib/logger';
import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { insufficientCreditsMessage } from '@/lib/server/credits/generation-hooks';
import { holdForWork } from '@/lib/server/credits/work';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import type { SceneOutline } from '@/lib/types/generation';
import { isVisualiseConfigured, makeVisualiseScene } from '@/lib/visualise/video/classroom';
import { sceneJobs } from '@/lib/visualise/video/scene-jobs';

const log = createLogger('VisualiseScenes');

export const runtime = 'nodejs';

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function lines(value: unknown, maxLines: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((line) => text(line, 300))
    .filter((line): line is string => !!line)
    .slice(0, maxLines);
}

export async function GET(req: NextRequest) {
  const stageId = text(new URL(req.url).searchParams.get('stageId'), 200);
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    const enabled = isVisualiseConfigured();
    const jobs = enabled && stageId ? sceneJobs().list(ownerId, stageId) : [];
    return ownerJson({ success: true, enabled, jobs }, 200, headers);
  });
}

export async function POST(req: NextRequest) {
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const stageId = text(body?.stageId, 200);
    const sceneId = text(body?.sceneId, 200);
    const title = text(body?.title, 200);
    if (!body || !stageId || !sceneId || !title) {
      return ownerApiError(
        'MISSING_REQUIRED_FIELD',
        400,
        'stageId, sceneId and title are required',
        headers,
      );
    }

    // A refused model answers 403 (through withRequestOwner) before anything starts.
    const { model, thinkingConfig, serverManaged, modelString } = await resolveModelFromRequest(
      req,
      'visualise',
    );
    if (!isVisualiseConfigured()) {
      return ownerApiError('INVALID_REQUEST', 409, 'Visualise videos are not switched on', headers);
    }

    const concept = text(body.concept, 200);
    const directive = text(body.languageDirective, 300);
    const lesson = text(body.lesson, 200);
    const outline: SceneOutline = {
      id: sceneId,
      type: 'interactive',
      title,
      description: [
        lesson && `Lesson: ${lesson}`,
        text(body.description, 1200),
        directive && `Classroom language: ${directive}`,
      ]
        .filter(Boolean)
        .join('\n'),
      keyPoints: lines(body.keyPoints, 8),
      order: 0,
      widgetType: 'visualise',
      widgetOutline: { concept: concept ?? title },
    };
    const topic = concept ?? title;

    // The price is held before anything starts, and settled by how the video ends.
    const held = await holdForWork(ownerId, 'visualise-video', 'visualise-video');
    if (!held.ok) {
      return ownerApiError(
        'INSUFFICIENT_CREDITS',
        402,
        insufficientCreditsMessage(held.needed, held.balance),
        headers,
      );
    }
    const { work } = held;
    // Set when the registry really starts a video: a slide already being made
    // answers its running job without starting (or charging) another.
    let startedNew = false;

    const started = sceneJobs().start({ ownerId, stageId, anchorSceneId: sceneId, topic }, () => {
      startedNew = true;
      return makeVisualiseScene(outline, {
        // Not tied to this request: the video keeps going when the student leaves.
        callModel: async (system, prompt) => {
          const reply = await callLLM(
            { model, system, prompt },
            'visualise',
            undefined,
            thinkingConfig,
            {
              serverManaged,
            },
          );
          return reply.text;
        },
        language: text(body.language, 20),
        log,
      }).then(
        async (scene) => {
          if (scene) await work.delivered();
          else await work.refund('Video was not finished');
          return scene;
        },
        async (error: unknown) => {
          await work.refund('Video was not finished');
          throw error;
        },
      );
    });
    if (!startedNew) await work.refund('Video was already being made');
    if (!started.ok) {
      return ownerApiError(
        'RATE_LIMITED',
        429,
        'Two visuals are already being made; try again when one is ready',
        headers,
      );
    }
    log.info(`Visualise scene for "${topic.slice(0, 60)}" started with ${modelString}`);
    return ownerJson({ success: true, job: started.job }, 202, headers);
  });
}
