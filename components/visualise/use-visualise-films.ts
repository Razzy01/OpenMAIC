'use client';

/**
 * Animated explainers made on the Visualise page, away from any classroom.
 *
 * They are made exactly as the classroom's "Visualise this slide" videos are
 * (the same background jobs, app/api/visualise/scenes, the same model slot and
 * render-service checks), filed under a classroom id of their own. The server
 * keeps making a video when the student leaves the page; the next visit finds
 * it ready and keeps it in My videos.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { announceCreditsChanged, isCreditsRefusal } from '@/lib/credits/client';
import { saveVisualisation, type SavedVisualisation } from '@/lib/visualise/library';
import { overlayVideoFrom } from '@/lib/visualise/overlay-store';
import type { SceneJob, SceneJobSummary } from '@/lib/visualise/video/scene-jobs';

/** The jobs of the Visualise page, as the scene-job routes file them. */
export const VISUALISE_PAGE_STAGE_ID = 'studyzi-visualise-page';

/** How often the page asks about videos being made. */
const POLL_MS = 6000;

export type FilmStart =
  | { result: 'started'; jobId: string }
  | { result: 'busy' | 'unavailable' | 'failed' | 'no-credits' };

/** Jobs this tab has already kept or reported, across remounts. */
const handled = new Set<string>();

/** What My videos keeps for a finished job; null when it holds no video. */
export function filmRecordFrom(
  job: SceneJob,
  topic: string,
): Omit<SavedVisualisation, 'id' | 'createdAt'> | null {
  const scene = job.scene;
  if (!scene) return null;
  const video = overlayVideoFrom(scene.title, scene.content);
  if (!video) return null;
  const config = (scene.content.widgetConfig ?? {}) as {
    duration?: unknown;
    scenes?: { title?: unknown; start?: unknown; end?: unknown }[];
  };
  const parts = Array.isArray(config.scenes) ? config.scenes : [];
  const steps = parts.flatMap((part) =>
    typeof part.start === 'number' && typeof part.end === 'number' && part.end > part.start
      ? [
          {
            heading: typeof part.title === 'string' ? part.title : '',
            start: part.start,
            duration: part.end - part.start,
          },
        ]
      : [],
  );
  const last = video.steps[video.steps.length - 1]?.end ?? 0;
  return {
    topic,
    title: video.title || topic,
    durationSec: typeof config.duration === 'number' ? config.duration : last,
    steps,
    film: { html: video.html, steps: [...video.steps] },
  };
}

async function json<T>(res: Response): Promise<T | null> {
  return (await res.json().catch(() => null)) as T | null;
}

function newSceneId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `topic-${crypto.randomUUID()}`
    : `topic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function useVisualiseFilms(options: {
  locale: string;
  /** A video was kept; `jobId` is the request it answers. */
  onSaved: (video: SavedVisualisation, jobId: string) => void;
  onFailed: (topic: string, jobId: string) => void;
}) {
  /** Whether videos can be made here; null until the server has said. */
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [making, setMaking] = useState<SceneJobSummary[]>([]);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const keep = useCallback(async (summary: SceneJobSummary) => {
    try {
      const res = await fetch(`/api/visualise/scenes/${encodeURIComponent(summary.id)}`);
      const data = await json<{ job?: SceneJob }>(res);
      const record = data?.job ? filmRecordFrom(data.job, summary.topic) : null;
      if (!record) {
        optionsRef.current.onFailed(summary.topic, summary.id);
        return;
      }
      let saved: SavedVisualisation;
      try {
        saved = await saveVisualisation(record);
      } catch (error) {
        console.warn('[visualise] could not save the video to My videos', error);
        saved = { ...record, id: `unsaved-${summary.id}`, createdAt: Date.now() };
      }
      optionsRef.current.onSaved(saved, summary.id);
    } finally {
      await fetch(`/api/visualise/scenes/${encodeURIComponent(summary.id)}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/visualise/scenes?stageId=${encodeURIComponent(VISUALISE_PAGE_STAGE_ID)}`,
      );
      const data = await json<{ enabled?: boolean; jobs?: SceneJobSummary[] }>(res);
      if (!res.ok || !data) return;
      setEnabled(data.enabled === true);
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      setMaking(jobs.filter((job) => job.status === 'making'));
      for (const job of jobs) {
        if (job.status === 'making' || handled.has(job.id)) continue;
        handled.add(job.id);
        if (job.status === 'ready') {
          void keep(job);
        } else {
          optionsRef.current.onFailed(job.topic, job.id);
          void fetch(`/api/visualise/scenes/${encodeURIComponent(job.id)}`, {
            method: 'DELETE',
          }).catch(() => undefined);
        }
      }
    } catch {
      // Offline for a moment: the next poll asks again.
    }
  }, [keep]);

  // Arrival: whether videos are on here, and any made while the student was away.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  // Ask again only while a video is being made.
  const busy = making.length > 0;
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [busy, refresh]);

  const start = useCallback(async (topic: string): Promise<FilmStart> => {
    const wanted = topic.trim().slice(0, 200);
    if (!wanted) return { result: 'failed' };
    try {
      const res = await fetch('/api/visualise/scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stageId: VISUALISE_PAGE_STAGE_ID,
          sceneId: newSceneId(),
          title: wanted,
          concept: wanted,
          description: `A student asked to see this explained visually: ${wanted}`,
          language: optionsRef.current.locale,
        }),
      });
      if (isCreditsRefusal(res)) return { result: 'no-credits' };
      if (res.status === 429) return { result: 'busy' };
      if (res.status === 409) {
        setEnabled(false);
        return { result: 'unavailable' };
      }
      const data = await json<{ job?: SceneJobSummary }>(res);
      if (!res.ok || !data?.job) return { result: 'failed' };
      const job = data.job;
      announceCreditsChanged();
      setMaking((current) => [...current.filter((other) => other.id !== job.id), job]);
      return { result: 'started', jobId: job.id };
    } catch {
      return { result: 'failed' };
    }
  }, []);

  return { enabled, making, start };
}
