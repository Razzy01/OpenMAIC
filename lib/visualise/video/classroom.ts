/**
 * Visualise in the classroom pipeline: when it is switched on, the outline may
 * plan a `visualise` scene, and the scene-content step makes its video here
 * with the scene's own model and the render service's checks. The package only
 * places the result (`@openmaic/generation`'s VisualiseGenerator); everything
 * that needs the app's models and services stays in the app.
 */
import 'server-only';

import type { WidgetConfigBase } from '@openmaic/dsl';
import { visualiseActions, type VisualiseGenerator } from '@openmaic/generation';

import type { SceneOutline } from '@/lib/types/generation';

import { getRenderServiceUrl } from '@/lib/server/render-service';

import type { CallModel } from '../generate';
import { generateVideo, type VideoChecker, type VideoResult } from './generate';
import { classroomPage } from './classroom-page';
import type { VideoRequest } from './prompts';
import type { Finding } from './findings';
import type { VisualiseSceneBody } from './scene-jobs';
import { renderServiceChecker } from './service-checker';
import { loadVisualiseSkill } from './skill';

/**
 * Visualise videos are made only when the deployment switches them on
 * (OPENMAIC_VISUALISE_ENABLED) and has a render service to check them with.
 */
export function isVisualiseConfigured(): boolean {
  const flag = process.env.OPENMAIC_VISUALISE_ENABLED;
  return (flag === 'true' || flag === '1') && Boolean(getRenderServiceUrl());
}

/** The concept and what the student should picture, from the scene's outline. */
export function videoRequestFor(outline: SceneOutline, language?: string): VideoRequest {
  const widget = outline.widgetOutline ?? {};
  const concept =
    typeof widget.concept === 'string' && widget.concept.trim()
      ? widget.concept.trim()
      : outline.title;
  const picture = typeof widget.picture === 'string' ? widget.picture.trim() : '';
  const context = [
    outline.description,
    picture ? `What the student should see: ${picture}` : '',
    outline.keyPoints?.length ? `Key points: ${outline.keyPoints.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return { topic: concept, ...(context ? { context } : {}), ...(language ? { language } : {}) };
}

/**
 * What the classroom keeps besides the page: each spoken step with its place
 * on the timeline, so the player can play the page a step at a time with the
 * teacher's voice, and the speech actions can be made from the same lines.
 */
export function visualiseWidgetConfig(result: VideoResult) {
  return {
    type: 'visualise' as const,
    title: result.script.title,
    duration: result.timed.total,
    scenes: result.timed.scenes.map((scene) => ({
      n: scene.n,
      title: scene.title,
      start: scene.start,
      end: scene.end,
    })),
    steps: result.timed.scenes.flatMap((scene) =>
      scene.steps.map((step) => ({
        n: step.n,
        scene: scene.n,
        say: step.say,
        start: step.start,
        end: step.end,
      })),
    ),
    /** Problems the checker still found; the video is kept, as every frame plays. */
    errors: result.errors,
  };
}

export interface ClassroomVisualiseOptions {
  callModel: CallModel;
  /** The classroom's language, e.g. "en"; speech and labels use it. */
  language?: string;
  /** Defaults to the render service. */
  checker?: VideoChecker;
  signal?: AbortSignal;
  log?: { info(message: string): void; warn(message: string): void };
}

/** The errors a video was kept with, short enough for one log line. */
export function keptErrors(findings: Finding[]): string {
  const errors = findings.filter((f) => f.severity === 'error');
  const shown = errors
    .slice(0, 12)
    .map(
      (f) =>
        `${f.code}${f.selector ? ` ${f.selector}` : ''}${f.time !== undefined ? ` @${f.time}s` : ''}: ${f.message.slice(0, 90)}`,
    );
  return (
    shown.join(' | ') +
    (errors.length > shown.length ? ` | +${errors.length - shown.length} more` : '')
  );
}

/** The scene-content step's video maker; null when Visualise is not available. */
export function createClassroomVisualise(
  options: ClassroomVisualiseOptions,
): VisualiseGenerator | null {
  const checker = options.checker ?? renderServiceChecker('visualise-classroom', options.signal);
  if (!checker) return null;
  return async (outline) => {
    try {
      const result = await generateVideo(videoRequestFor(outline, options.language), {
        skill: loadVisualiseSkill(),
        callModel: options.callModel,
        checker,
        signal: options.signal,
        onProgress: (stage, detail) =>
          options.log?.info(`Visualise "${outline.title}": ${stage}${detail ? ` ${detail}` : ''}`),
      });
      if (result.errors > 0) {
        options.log?.warn(
          `Visualise "${outline.title}" kept with ${result.errors} checker error(s): ${keptErrors(result.findings)}`,
        );
      }
      return { html: classroomPage(result.html), widgetConfig: visualiseWidgetConfig(result) };
    } catch (error) {
      options.log?.warn(
        `Visualise "${outline.title}" failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  };
}

/**
 * A finished video scene for "Visualise this slide": the page, its steps and
 * the teacher's lines, ready for the classroom to place after the slide.
 * Null when the video could not be made (the reason is logged).
 */
export async function makeVisualiseScene(
  outline: SceneOutline,
  options: ClassroomVisualiseOptions,
): Promise<VisualiseSceneBody | null> {
  const generate = createClassroomVisualise(options);
  if (!generate) return null;
  const video = await generate(outline);
  if (!video?.html) return null;
  const widgetConfig: WidgetConfigBase = { ...video.widgetConfig, type: 'visualise' };
  return {
    title:
      typeof widgetConfig.title === 'string' && widgetConfig.title.trim()
        ? widgetConfig.title.trim()
        : outline.title,
    content: {
      type: 'interactive',
      url: '',
      html: video.html,
      widgetType: 'visualise',
      widgetConfig,
    },
    actions: visualiseActions(widgetConfig),
  };
}
