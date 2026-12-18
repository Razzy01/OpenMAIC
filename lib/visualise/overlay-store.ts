/**
 * A Visualise video shown over the classroom, the way the whiteboard is: it
 * opens over the current slide, plays with the teacher's lines, and closes
 * back to the lesson where it was. Nothing is added to the lesson's slides.
 *
 * A finished video is remembered for its slide in this browser
 * (`localStorage`), so the slide's Visualise button can show it again later.
 */
import { create } from 'zustand';

/** One spoken step: the stretch of the video's timeline and what is said over it. */
export interface OverlayStep {
  readonly say: string;
  readonly start?: number;
  readonly end?: number;
}

export interface OverlayVideo {
  readonly title: string;
  /** The classroom page (`classroomPage`), as the job made it. */
  readonly html: string;
  readonly steps: readonly OverlayStep[];
}

/** The video in a scene's content, or null when it has none to show. */
export function overlayVideoFrom(
  title: string,
  content: { html?: unknown; widgetConfig?: unknown } | undefined,
): OverlayVideo | null {
  const html = typeof content?.html === 'string' ? content.html : '';
  if (!html) return null;
  const config = (content?.widgetConfig ?? {}) as { steps?: unknown };
  const raw = Array.isArray(config.steps) ? config.steps : [];
  const steps = raw.flatMap((item): OverlayStep[] => {
    const step = (item ?? {}) as { say?: unknown; start?: unknown; end?: unknown };
    if (typeof step.say !== 'string' || !step.say.trim()) return [];
    const timed =
      typeof step.start === 'number' && typeof step.end === 'number' && step.end > step.start;
    return [
      timed
        ? { say: step.say.trim(), start: step.start as number, end: step.end as number }
        : { say: step.say.trim() },
    ];
  });
  return { title, html, steps };
}

const STORE_KEY = 'studyzi.visualise.slideVideos.v1';
/** Videos kept per browser; the oldest go first. */
const KEEP = 12;

type Kept = Record<string, OverlayVideo & { savedAt: number }>;

function keyFor(stageId: string, sceneId: string): string {
  return `${stageId}::${sceneId}`;
}

function readKept(): Kept {
  try {
    const raw = globalThis.localStorage?.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as Kept) : {};
  } catch {
    return {};
  }
}

/** Remember a slide's video in this browser (best effort: a full store keeps fewer). */
export function rememberSlideVideo(stageId: string, sceneId: string, video: OverlayVideo): void {
  const key = keyFor(stageId, sceneId);
  const others = Object.entries(readKept())
    .filter(([k]) => k !== key)
    .sort((a, b) => b[1].savedAt - a[1].savedAt);
  // The new video first, so it is the last to go when space is short.
  const entries: [string, Kept[string]][] = [[key, { ...video, savedAt: Date.now() }], ...others];
  for (let keep = Math.min(KEEP, entries.length); keep > 0; keep--) {
    try {
      globalThis.localStorage?.setItem(
        STORE_KEY,
        JSON.stringify(Object.fromEntries(entries.slice(0, keep))),
      );
      return;
    } catch {
      // Over the browser's quota: try again with fewer.
    }
  }
}

/** The video remembered for a slide, if any. */
export function slideVideo(stageId: string, sceneId: string): OverlayVideo | null {
  const found = readKept()[keyFor(stageId, sceneId)];
  return found ? { title: found.title, html: found.html, steps: found.steps } : null;
}

interface OverlayState {
  video: OverlayVideo | null;
  /** Bumped on every open, so the same video opened again starts over. */
  run: number;
  open: (video: OverlayVideo) => void;
  close: () => void;
}

export const useVisualiseOverlay = create<OverlayState>((set) => ({
  video: null,
  run: 0,
  open: (video) => set((state) => ({ video, run: state.run + 1 })),
  close: () => set({ video: null }),
}));
