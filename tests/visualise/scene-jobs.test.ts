import { describe, expect, it } from 'vitest';

import type { Scene } from '@/lib/types/stage';
import { sceneFromJob, sceneJobRequest } from '@/lib/visualise/scene-jobs-client';
import {
  KEEP_FINISHED_MS,
  MAKING_TIMEOUT_MS,
  MAX_MAKING_PER_OWNER,
  SceneJobRegistry,
  type VisualiseSceneBody,
} from '@/lib/visualise/video/scene-jobs';

const BODY: VisualiseSceneBody = {
  title: 'How a motor turns',
  content: {
    type: 'interactive',
    url: '',
    html: '<html></html>',
    widgetType: 'visualise',
    widgetConfig: { type: 'visualise', steps: [] },
  },
  actions: [{ id: 'a1', type: 'speech', text: 'The coil turns.' }],
};

const slide = (n: number) => ({
  ownerId: 'owner-a',
  stageId: 'stage-1',
  anchorSceneId: `scene-${n}`,
  topic: `Topic ${n}`,
});

/** A make() the test finishes by hand. */
function pending() {
  let finish!: (body: VisualiseSceneBody | null) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<VisualiseSceneBody | null>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { make: () => promise, finish, fail };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Visualise scene jobs', () => {
  it('makes a video in the background and keeps the scene until it is collected', async () => {
    const jobs = new SceneJobRegistry();
    const work = pending();
    const started = jobs.start(slide(1), work.make);
    expect(started).toMatchObject({ ok: true, job: { status: 'making', topic: 'Topic 1' } });
    if (!started.ok) return;
    expect(jobs.list('owner-a', 'stage-1').map((job) => job.status)).toEqual(['making']);

    work.finish(BODY);
    await settle();
    const [ready] = jobs.list('owner-a', 'stage-1');
    expect(ready.status).toBe('ready');
    expect(ready).not.toHaveProperty('scene');
    expect(jobs.get('owner-a', started.job.id)?.scene).toEqual(BODY);

    expect(jobs.forget('owner-a', started.job.id)).toBe(true);
    expect(jobs.list('owner-a', 'stage-1')).toEqual([]);
  });

  it('marks a job failed when the video could not be made or threw', async () => {
    const jobs = new SceneJobRegistry();
    const empty = pending();
    const broken = pending();
    jobs.start(slide(1), empty.make);
    jobs.start(slide(2), broken.make);
    empty.finish(null);
    broken.fail(new Error('model down'));
    await settle();
    expect(jobs.list('owner-a', 'stage-1').map((job) => job.status)).toEqual(['failed', 'failed']);
    expect(
      jobs.start(slide(3), () => {
        throw new Error('sync throw');
      }),
    ).toMatchObject({ ok: true });
    await settle();
    expect(jobs.list('owner-a', 'stage-1').at(-1)?.status).toBe('failed');
  });

  it('returns the job already making a slide, and replaces a finished one', async () => {
    const jobs = new SceneJobRegistry();
    const first = pending();
    const a = jobs.start(slide(1), first.make);
    let calls = 0;
    const b = jobs.start(slide(1), () => {
      calls += 1;
      return Promise.resolve(BODY);
    });
    expect(calls).toBe(0);
    expect(a.ok && b.ok && a.job.id === b.job.id).toBe(true);

    first.finish(null);
    await settle();
    const again = jobs.start(slide(1), () => Promise.resolve(BODY));
    expect(again.ok && a.ok && again.job.id !== a.job.id).toBe(true);
    expect(jobs.list('owner-a', 'stage-1')).toHaveLength(1);
  });

  it('limits how many videos one student makes at once', () => {
    const jobs = new SceneJobRegistry();
    for (let n = 1; n <= MAX_MAKING_PER_OWNER; n += 1) {
      expect(jobs.start(slide(n), pending().make).ok).toBe(true);
    }
    expect(jobs.start(slide(99), pending().make)).toEqual({ ok: false, reason: 'busy' });
    expect(jobs.start({ ...slide(99), ownerId: 'owner-b' }, pending().make).ok).toBe(true);
  });

  it("never shows or hands over another student's job", async () => {
    const jobs = new SceneJobRegistry();
    const started = jobs.start(slide(1), () => Promise.resolve(BODY));
    await settle();
    if (!started.ok) throw new Error('not started');
    expect(jobs.list('owner-b', 'stage-1')).toEqual([]);
    expect(jobs.get('owner-b', started.job.id)).toBeUndefined();
    expect(jobs.forget('owner-b', started.job.id)).toBe(false);
    expect(jobs.get('owner-a', started.job.id)?.status).toBe('ready');
  });

  it('gives up on a lost job and forgets finished ones after a day', async () => {
    let now = 1_000;
    const jobs = new SceneJobRegistry(() => now);
    jobs.start(slide(1), pending().make);
    jobs.start(slide(2), () => Promise.resolve(BODY));
    await settle();
    now += MAKING_TIMEOUT_MS + 1;
    expect(jobs.list('owner-a', 'stage-1').map((job) => job.status)).toEqual(['failed', 'ready']);
    now += KEEP_FINISHED_MS + 1;
    expect(jobs.list('owner-a', 'stage-1')).toEqual([]);
  });
});

describe('the classroom side of a scene job', () => {
  const scene = {
    id: 'scene-7',
    stageId: 'stage-1',
    type: 'slide',
    title: 'Electric motors',
    order: 7,
    outlineId: 'outline-7',
  } as unknown as Scene;

  it("asks for the slide's own outline, language and the narrower idea", () => {
    expect(
      sceneJobRequest({
        stage: { id: 'stage-1', languageDirective: 'Teach in English' },
        scene,
        outlines: [
          {
            id: 'outline-7',
            type: 'slide',
            title: 'Motors',
            description: 'How a current-carrying coil turns in a field.',
            keyPoints: ['Force on a wire', 'Commutator'],
            order: 7,
          },
        ],
        concept: ' the commutator ',
        locale: 'en-US',
      }),
    ).toEqual({
      stageId: 'stage-1',
      sceneId: 'scene-7',
      title: 'Electric motors',
      description: 'How a current-carrying coil turns in a field.',
      keyPoints: ['Force on a wire', 'Commutator'],
      concept: 'the commutator',
      languageDirective: 'Teach in English',
      language: 'en-US',
    });
  });

  it("sends the lesson's name and the teacher's words for a page without an outline", () => {
    const page = {
      ...scene,
      title: 'Worked example',
      outlineId: undefined,
      content: { type: 'slide' },
      actions: [
        { id: 'a1', type: 'speech', text: 'Factorise x squared plus seven x plus twelve.' },
        { id: 'a2', type: 'spotlight', elementId: 'e1' },
        { id: 'a3', type: 'speech', text: 'Three and four fit.' },
      ],
    } as unknown as Scene;
    expect(
      sceneJobRequest({ stage: { id: 'stage-1', name: 'Quadratics' }, scene: page, outlines: [] }),
    ).toEqual({
      stageId: 'stage-1',
      sceneId: 'scene-7',
      title: 'Worked example',
      description: 'Factorise x squared plus seven x plus twelve. Three and four fit.',
      keyPoints: [],
      lesson: 'Quadratics',
    });
  });

  it('makes a quiz page a video about the lesson, not about taking a quiz', () => {
    const quiz = {
      ...scene,
      type: 'quiz',
      title: 'Check Your Mastery',
      outlineId: undefined,
      content: {
        type: 'quiz',
        questions: [
          { id: 'q1', type: 'single', question: 'Factorise x² − 7x + 10.', answer: ['B'] },
        ],
      },
      actions: [{ id: 'a1', type: 'speech', text: "Now let's check your skills." }],
    } as unknown as Scene;
    const request = sceneJobRequest({
      stage: { id: 'stage-1', name: 'Factorising Quadratics' },
      scene: quiz,
      outlines: [],
    });
    expect(request).toMatchObject({
      title: 'Check Your Mastery',
      concept: 'Factorising Quadratics',
      lesson: 'Factorising Quadratics',
    });
    expect(request.description).toContain('- Factorise x² − 7x + 10.');
    expect(request.description).toContain('never show or answer');
    expect(request.description).not.toContain("let's check");
  });

  it('builds the scene placed after the slide, once per job', () => {
    const job = {
      id: 'job-1',
      stageId: 'stage-1',
      anchorSceneId: 'scene-7',
      topic: 'Electric motors',
      status: 'ready' as const,
      startedAt: 1,
      scene: BODY,
    };
    const placed = sceneFromJob(job, 'stage-1');
    expect(placed).toMatchObject({
      id: 'visual_job-1',
      stageId: 'stage-1',
      type: 'interactive',
      title: 'How a motor turns',
      content: { widgetType: 'visualise', html: '<html></html>' },
      actions: BODY.actions,
    });
    expect(sceneFromJob({ ...job, scene: undefined }, 'stage-1')).toBeNull();
  });
});
