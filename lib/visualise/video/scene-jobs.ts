/**
 * Visualise scene jobs: "Visualise this slide" (and the teacher's "Show me
 * visually") make a video in the background, without holding the student's
 * request open. A job keeps going when the student leaves the page; the
 * finished scene waits here until their classroom collects it and places it
 * after the slide (through the classroom's own save), or until it expires.
 *
 * Jobs live in this server's memory: one app server, as Studyzi runs today.
 * A restart loses the jobs in flight (the student sees "try again"); several
 * app servers would need a shared store instead.
 */
import type { Action, WidgetConfigBase } from '@openmaic/dsl';
import { nanoid } from 'nanoid';

export type SceneJobStatus = 'making' | 'ready' | 'failed';

/** What a video scene holds besides its place in the classroom. */
export interface VisualiseSceneBody {
  title: string;
  content: {
    type: 'interactive';
    url: '';
    html: string;
    widgetType: 'visualise';
    widgetConfig: WidgetConfigBase;
  };
  actions: Action[];
}

/** What the classroom is told about a job while it is made. */
export interface SceneJobSummary {
  id: string;
  stageId: string;
  /** The slide the video explains; the scene goes right after it. */
  anchorSceneId: string;
  /** The concept, as the student sees it in the progress pill and the notice. */
  topic: string;
  status: SceneJobStatus;
  startedAt: number;
  finishedAt?: number;
}

export interface SceneJob extends SceneJobSummary {
  scene?: VisualiseSceneBody;
}

interface StoredJob extends SceneJob {
  ownerId: string;
}

/** Videos one student may have in the making at once. */
export const MAX_MAKING_PER_OWNER = 2;
/** How long a finished (or failed) job waits to be collected. */
export const KEEP_FINISHED_MS = 24 * 60 * 60 * 1000;
/** A job still "making" after this is treated as failed (a lost worker). */
export const MAKING_TIMEOUT_MS = 20 * 60 * 1000;
/** Finished jobs kept per student; the oldest go first. */
export const MAX_KEPT_PER_OWNER = 20;

export type StartSceneJob = { ok: true; job: SceneJobSummary } | { ok: false; reason: 'busy' };

function summary(job: StoredJob): SceneJobSummary {
  const { id, stageId, anchorSceneId, topic, status, startedAt, finishedAt } = job;
  return {
    id,
    stageId,
    anchorSceneId,
    topic,
    status,
    startedAt,
    ...(finishedAt ? { finishedAt } : {}),
  };
}

export class SceneJobRegistry {
  private readonly jobs = new Map<string, StoredJob>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Start making a video for a slide. A slide already being made returns that
   * job; a failed or uncollected one for the same slide is replaced. `make`
   * starts at once; null or a throw marks the job failed.
   */
  start(
    input: { ownerId: string; stageId: string; anchorSceneId: string; topic: string },
    make: () => Promise<VisualiseSceneBody | null>,
  ): StartSceneJob {
    this.prune();
    const mine = [...this.jobs.values()].filter((job) => job.ownerId === input.ownerId);
    const sameSlide = mine.filter(
      (job) => job.stageId === input.stageId && job.anchorSceneId === input.anchorSceneId,
    );
    const making = sameSlide.find((job) => job.status === 'making');
    if (making) return { ok: true, job: summary(making) };
    for (const job of sameSlide) this.jobs.delete(job.id);
    if (mine.filter((job) => job.status === 'making').length >= MAX_MAKING_PER_OWNER) {
      return { ok: false, reason: 'busy' };
    }

    const job: StoredJob = {
      id: nanoid(),
      ownerId: input.ownerId,
      stageId: input.stageId,
      anchorSceneId: input.anchorSceneId,
      topic: input.topic,
      status: 'making',
      startedAt: this.now(),
    };
    this.jobs.set(job.id, job);
    const finish = (scene: VisualiseSceneBody | null) => {
      if (this.jobs.get(job.id) !== job) return;
      job.status = scene ? 'ready' : 'failed';
      job.finishedAt = this.now();
      if (scene) job.scene = scene;
    };
    let made: Promise<VisualiseSceneBody | null>;
    try {
      made = make();
    } catch {
      made = Promise.resolve(null);
    }
    made.then(finish, () => finish(null));
    return { ok: true, job: summary(job) };
  }

  /** The student's jobs for one classroom, oldest first. */
  list(ownerId: string, stageId: string): SceneJobSummary[] {
    this.prune();
    return [...this.jobs.values()]
      .filter((job) => job.ownerId === ownerId && job.stageId === stageId)
      .sort((a, b) => a.startedAt - b.startedAt)
      .map(summary);
  }

  /** One job with its scene, when it is the student's. */
  get(ownerId: string, id: string): SceneJob | undefined {
    this.prune();
    const job = this.jobs.get(id);
    if (!job || job.ownerId !== ownerId) return undefined;
    return { ...summary(job), ...(job.scene ? { scene: job.scene } : {}) };
  }

  /** Forget a job (collected, dismissed or cancelled). */
  forget(ownerId: string, id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.ownerId !== ownerId) return false;
    return this.jobs.delete(id);
  }

  private prune(): void {
    const now = this.now();
    for (const job of this.jobs.values()) {
      if (job.status === 'making' && now - job.startedAt > MAKING_TIMEOUT_MS) {
        job.status = 'failed';
        job.finishedAt = now;
      }
      if (job.status !== 'making' && now - (job.finishedAt ?? job.startedAt) > KEEP_FINISHED_MS) {
        this.jobs.delete(job.id);
      }
    }
    const byOwner = new Map<string, StoredJob[]>();
    for (const job of this.jobs.values()) {
      if (job.status === 'making') continue;
      byOwner.set(job.ownerId, [...(byOwner.get(job.ownerId) ?? []), job]);
    }
    for (const finished of byOwner.values()) {
      finished
        .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
        .slice(MAX_KEPT_PER_OWNER)
        .forEach((job) => this.jobs.delete(job.id));
    }
  }
}

const GLOBAL_KEY = Symbol.for('studyzi.visualise.sceneJobs');

/** The app server's registry (one per process, kept across dev reloads). */
export function sceneJobs(): SceneJobRegistry {
  const holder = globalThis as unknown as Record<symbol, SceneJobRegistry | undefined>;
  holder[GLOBAL_KEY] ??= new SceneJobRegistry();
  return holder[GLOBAL_KEY];
}
