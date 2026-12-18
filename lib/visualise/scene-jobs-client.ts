'use client';

/**
 * The classroom's side of Visualise scene jobs (app/api/visualise/scenes):
 * start a video for a slide, follow the jobs of the open classroom, and place
 * each finished video right after its slide through the classroom's own save.
 *
 * The server keeps making a video when the student leaves; the next time the
 * classroom opens, `refresh` finds it and it is placed then.
 */
import { create } from 'zustand';

import { announceCreditsChanged, isCreditsRefusal } from '@/lib/credits/client';
import { resolveSceneOutline } from '@/lib/agent/client/resolve-scene-outline';
import type { Scene, Stage } from '@/lib/types/stage';
import type { SceneOutline } from '@/lib/types/generation';
import type { SceneJob, SceneJobSummary } from '@/lib/visualise/video/scene-jobs';

export type { SceneJobSummary };

export type StartResult = 'started' | 'busy' | 'unavailable' | 'failed' | 'no-credits';

interface SceneJobsState {
  /** Whether videos can be made here; null until the server has said. */
  enabled: boolean | null;
  stageId: string | null;
  jobs: SceneJobSummary[];
  refresh: (stageId: string) => Promise<SceneJobSummary[]>;
  start: (input: StartInput) => Promise<StartResult>;
  /** The finished scene, ready to place; null when it is gone. */
  collect: (id: string) => Promise<SceneJob | null>;
  forget: (id: string) => Promise<void>;
}

export interface StartInput {
  stage: Pick<Stage, 'id' | 'languageDirective'>;
  scene: Scene;
  outlines: SceneOutline[];
  /** The idea to explain, when narrower than the slide (the teacher's offer). */
  concept?: string;
  /** The student's language code, e.g. "en-US". */
  locale?: string;
}

/** The request body for one slide, from its outline. */
export function sceneJobRequest(input: StartInput) {
  const outline = resolveSceneOutline(input.scene, input.outlines);
  return {
    stageId: input.stage.id,
    sceneId: input.scene.id,
    title: input.scene.title || outline.title,
    description: outline.description,
    keyPoints: outline.keyPoints,
    ...(input.concept?.trim() ? { concept: input.concept.trim() } : {}),
    ...(input.stage.languageDirective ? { languageDirective: input.stage.languageDirective } : {}),
    ...(input.locale ? { language: input.locale } : {}),
  };
}

/**
 * The scene to place after the slide. Its id is the job's, so placing the same
 * job twice (two open tabs) is caught by the caller.
 */
export function sceneFromJob(job: SceneJob, stageId: string): Scene | null {
  if (!job.scene) return null;
  const now = Date.now();
  return {
    id: `visual_${job.id}`,
    stageId,
    type: 'interactive',
    title: job.scene.title,
    order: 0,
    content: job.scene.content,
    actions: job.scene.actions,
    createdAt: now,
    updatedAt: now,
  } as unknown as Scene;
}

async function json<T>(res: Response): Promise<T | null> {
  return (await res.json().catch(() => null)) as T | null;
}

export const useVisualiseSceneJobs = create<SceneJobsState>((set, get) => ({
  enabled: null,
  stageId: null,
  jobs: [],

  refresh: async (stageId) => {
    try {
      const res = await fetch(`/api/visualise/scenes?stageId=${encodeURIComponent(stageId)}`);
      const data = await json<{ enabled?: boolean; jobs?: SceneJobSummary[] }>(res);
      if (!res.ok || !data) return get().jobs;
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      set({ enabled: !!data.enabled, stageId, jobs });
      return jobs;
    } catch {
      return get().jobs;
    }
  },

  start: async (input) => {
    try {
      const res = await fetch('/api/visualise/scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sceneJobRequest(input)),
      });
      if (isCreditsRefusal(res)) return 'no-credits';
      if (res.status === 429) return 'busy';
      if (res.status === 409) {
        set({ enabled: false });
        return 'unavailable';
      }
      const data = await json<{ job?: SceneJobSummary }>(res);
      if (!res.ok || !data?.job) return 'failed';
      const job = data.job;
      announceCreditsChanged();
      set((state) => ({
        stageId: input.stage.id,
        jobs: [
          ...state.jobs.filter(
            (other) => other.id !== job.id && other.anchorSceneId !== job.anchorSceneId,
          ),
          job,
        ],
      }));
      return 'started';
    } catch {
      return 'failed';
    }
  },

  collect: async (id) => {
    try {
      const res = await fetch(`/api/visualise/scenes/${encodeURIComponent(id)}`);
      const data = await json<{ job?: SceneJob }>(res);
      return res.ok && data?.job ? data.job : null;
    } catch {
      return null;
    }
  },

  forget: async (id) => {
    set((state) => ({ jobs: state.jobs.filter((job) => job.id !== id) }));
    try {
      await fetch(`/api/visualise/scenes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // A job the server still holds expires there by itself.
    }
  },
}));
