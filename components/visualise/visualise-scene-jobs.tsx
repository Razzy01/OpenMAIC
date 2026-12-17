'use client';

/**
 * "Visualise this slide" in the classroom: start a video for a slide, follow
 * it while the lecture carries on, and when it is ready keep it for that
 * slide and say so quietly (Watch now / Later). Watching opens it over the
 * slide like the whiteboard (`visualise-overlay`); the lesson's slides are
 * not changed. Nothing plays by itself.
 */
import { useCallback, useEffect } from 'react';
import { toast } from 'sonner';

import { useI18n } from '@/lib/hooks/use-i18n';
import { useStageStore } from '@/lib/store';
import type { Scene } from '@/lib/types/stage';
import {
  overlayVideoFrom,
  rememberSlideVideo,
  slideVideo,
  useVisualiseOverlay,
} from '@/lib/visualise/overlay-store';
import {
  sceneFromJob,
  useVisualiseSceneJobs,
  type SceneJobSummary,
} from '@/lib/visualise/scene-jobs-client';

/** How often the classroom asks about videos being made. */
const POLL_MS = 6000;

/**
 * Jobs this tab has already placed or reported. Shared by every mounted
 * watcher: the header is drawn in more than one place, and each video must be
 * placed and announced once.
 */
const handledJobs = new Set<string>();

/** Whether a slide can be visualised: any scene but a video itself. */
export function canVisualiseScene(scene: Scene | null | undefined): scene is Scene {
  if (!scene) return false;
  const content = scene.content as { type?: string; widgetType?: string } | undefined;
  return !(content?.type === 'interactive' && content.widgetType === 'visualise');
}

/**
 * Starts a video for a scene. Answers false when videos are not available here,
 * so the caller can offer the step-by-step board instead.
 */
export function useStartVisualiseScene() {
  const { t, locale } = useI18n();
  const start = useVisualiseSceneJobs((s) => s.start);

  return useCallback(
    async (scene: Scene, concept?: string): Promise<boolean> => {
      const { stage, outlines } = useStageStore.getState();
      if (!stage) return false;
      const result = await start({ stage, scene, outlines, concept, locale });
      if (result === 'unavailable') return false;
      if (result === 'started') {
        toast(t('visualise.sceneStarted'), { description: t('visualise.sceneStartedHint') });
      } else if (result === 'busy') {
        toast(t('visualise.sceneBusy'));
      } else if (result === 'no-credits') {
        toast.error(t('credits.notEnough'));
      } else {
        toast.error(t('visualise.sceneFailed', { topic: concept || scene.title }));
      }
      return true;
    },
    [locale, start, t],
  );
}

/**
 * Follows the open classroom's videos: it polls only while a video is being
 * made, and places each finished one once, however many copies are mounted.
 */
export function VisualiseSceneJobs() {
  const { t } = useI18n();
  const stageId = useStageStore((s) => s.stage?.id);
  const jobs = useVisualiseSceneJobs((s) => s.jobs);
  const jobsStageId = useVisualiseSceneJobs((s) => s.stageId);
  const refresh = useVisualiseSceneJobs((s) => s.refresh);
  const collect = useVisualiseSceneJobs((s) => s.collect);
  const forget = useVisualiseSceneJobs((s) => s.forget);
  const startScene = useStartVisualiseScene();

  useEffect(() => {
    if (stageId) void refresh(stageId);
  }, [stageId, refresh]);

  const making = stageId === jobsStageId && jobs.some((job) => job.status === 'making');
  useEffect(() => {
    if (!stageId || !making) return;
    const timer = window.setInterval(() => void refresh(stageId), POLL_MS);
    return () => window.clearInterval(timer);
  }, [stageId, making, refresh]);

  const place = useCallback(
    async (summary: SceneJobSummary) => {
      const job = await collect(summary.id);
      const store = useStageStore.getState();
      if (!job || store.stage?.id !== summary.stageId) return;
      const scene = sceneFromJob(job, summary.stageId);
      if (!scene) return;
      const video = overlayVideoFrom(
        scene.title,
        scene.content as unknown as { html?: unknown; widgetConfig?: unknown },
      );
      if (!video) return;
      rememberSlideVideo(summary.stageId, summary.anchorSceneId, video);
      await forget(summary.id);
      toast.success(t('visualise.sceneReady', { topic: summary.topic }), {
        duration: 15000,
        action: {
          label: t('visualise.watchNow'),
          onClick: () => useVisualiseOverlay.getState().open(video),
        },
        cancel: { label: t('visualise.later'), onClick: () => {} },
      });
    },
    [collect, forget, t],
  );

  const reportFailure = useCallback(
    (summary: SceneJobSummary) => {
      void forget(summary.id);
      toast.error(t('visualise.sceneFailed', { topic: summary.topic }), {
        duration: 15000,
        action: {
          label: t('visualise.tryAgain'),
          onClick: () => {
            const anchor = useStageStore.getState().getSceneById(summary.anchorSceneId);
            if (anchor) {
              void startScene(anchor, summary.topic === anchor.title ? undefined : summary.topic);
            }
          },
        },
      });
    },
    [forget, startScene, t],
  );

  useEffect(() => {
    if (!stageId || stageId !== jobsStageId) return;
    for (const job of jobs) {
      if (job.status === 'making' || handledJobs.has(job.id)) continue;
      handledJobs.add(job.id);
      if (job.status === 'ready') void place(job);
      else reportFailure(job);
    }
  }, [jobs, jobsStageId, stageId, place, reportFailure]);

  return null;
}

/**
 * Show the video already made for a scene over the classroom. False when the
 * scene has none, so the caller makes one.
 */
export function openSlideVideo(scene: Scene | null | undefined): boolean {
  const stageId = useStageStore.getState().stage?.id;
  if (!scene || !stageId) return false;
  const video = slideVideo(stageId, scene.id);
  if (!video) return false;
  useVisualiseOverlay.getState().open(video);
  return true;
}

/** The video being made for a scene, for its progress pill. */
export function useVisualiseJobFor(sceneId: string | null | undefined) {
  const stageId = useStageStore((s) => s.stage?.id);
  return useVisualiseSceneJobs((s) =>
    sceneId && s.stageId === stageId
      ? s.jobs.find((job) => job.anchorSceneId === sceneId && job.status === 'making')
      : undefined,
  );
}
