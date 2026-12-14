/**
 * Visualise, live: one real run through the classroom with Visualise on.
 *
 * Against a running app (BASE_URL) that has a model, a voice, a render service
 * and OPENMAIC_VISUALISE_ENABLED, it
 *   1. generates a classroom on a topic a picture explains, and reports
 *      whether the outline planned a Visualise scene and whether it was made;
 *   2. opens the classroom and plays that scene, taking screenshots;
 *   3. taps "Visualise this slide" on the first slide, waits for the video to
 *      be ready, checks it was placed right after the slide (and saved), then
 *      watches it.
 * Everything it sees goes to OUT_DIR: screenshots, a screen recording, the
 * browser console, and summary.json / summary.md. It does not stop at the
 * first problem: each part reports what happened, and the exit code says
 * whether every part passed.
 *
 * Used by .github/workflows/visualise-live.yml; it costs model tokens.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT = process.env.OUT_DIR ?? 'visualise-live';
const TOPIC =
  process.env.VISUALISE_TOPIC ??
  'How an electric motor works (A-level physics): the force on a current-carrying coil in a magnetic field, and how the split-ring commutator keeps it turning. A short lesson of about 5 scenes; include one short animated explainer video for the hardest idea.';
const MINUTE = 60_000;

const summary = { base: BASE, topic: TOPIC, startedAt: new Date().toISOString(), parts: {} };
const started = Date.now();
const elapsed = () => `${Math.round((Date.now() - started) / 1000)}s`;
const log = (message) => console.log(`[visualise-live ${elapsed()}] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function shot(page, name) {
  try {
    await page.screenshot({ path: join(OUT, 'screens', `${name}.png`) });
  } catch (error) {
    log(`screenshot ${name} failed: ${error.message}`);
  }
}

async function getJson(page, path) {
  const res = await page.request.get(`${BASE}${path}`);
  return { status: res.status(), body: await res.json().catch(() => null) };
}

/** A part of the run: records its result and never throws. */
async function part(name, run) {
  log(`--- ${name}`);
  const record = { ok: false, notes: [] };
  summary.parts[name] = record;
  try {
    await run(record);
  } catch (error) {
    record.error = error instanceof Error ? error.message : String(error);
    log(`${name} failed: ${record.error}`);
  }
  log(`${name}: ${record.ok ? 'PASS' : 'FAIL'}`);
  return record;
}

const isVisual = (scene) =>
  scene?.type === 'interactive' && scene?.content?.widgetType === 'visualise';

async function playScene(page, label, seconds) {
  const overlayPlay = page.locator('div[class*="z-[102]"] div.pointer-events-auto').first();
  if (await overlayPlay.isVisible().catch(() => false)) await overlayPlay.dispatchEvent('click');
  for (let s = 0; s <= seconds; s += 5) {
    await shot(page, `${label}-${String(s).padStart(3, '0')}s`);
    await sleep(5000);
  }
  // Keep the video's page itself, to see what the layout passes did.
  for (const frame of page.frames()) {
    const html = await frame
      .evaluate(() => (window.__timelines ? document.documentElement.outerHTML : ''))
      .catch(() => '');
    if (html) {
      await writeFile(join(OUT, `${label}.html`), html).catch(() => {});
      break;
    }
  }
}

async function main() {
  await mkdir(join(OUT, 'screens'), { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' },
    recordVideo: { dir: join(OUT, 'video'), size: { width: 1440, height: 900 } },
  });
  // The checks read English text: pin the app's language, whatever the runner's.
  await context.addCookies([{ name: 'locale', value: 'en-US', url: BASE }]);
  const page = await context.newPage();
  const consoleLines = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      consoleLines.push(`[${elapsed()}] ${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => consoleLines.push(`[${elapsed()}] pageerror: ${error.message}`));

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 10 * MINUTE });
  await shot(page, '00-home');
  const config = await getJson(page, '/api/visualise/scenes?stageId=none');
  summary.videosEnabled = config.body?.enabled ?? null;
  log(`videos enabled on the server: ${summary.videosEnabled}`);

  let stageId = null;
  let scenes = [];

  await part('1. generate a classroom', async (record) => {
    const res = await page.request.post(`${BASE}/api/generation-runs`, {
      data: { requirement: TOPIC, outlineReview: 'auto', interactive: true },
    });
    const body = await res.json().catch(() => null);
    const run = body?.run ?? body;
    if (!res.ok() || !run?.id)
      throw new Error(`start refused: ${res.status()} ${JSON.stringify(body)}`);
    record.runId = run.id;
    let last = '';
    const deadline = Date.now() + 80 * MINUTE;
    let snapshot = run;
    while (Date.now() < deadline) {
      const now = await getJson(page, `/api/generation-runs/${run.id}`);
      snapshot = now.body?.run ?? now.body ?? snapshot;
      const progress = `${snapshot.state} ${snapshot.step ?? ''} ${JSON.stringify(snapshot.progress ?? {})}`;
      if (progress !== last) log(`run: ${progress}`);
      last = progress;
      if (['completed', 'paused', 'ended'].includes(snapshot.state)) break;
      await sleep(10_000);
    }
    record.state = snapshot.state;
    record.error = snapshot.error ?? undefined;
    const planned = (snapshot.outline?.scenes ?? snapshot.outline?.outlines ?? []).filter(
      (outline) => outline?.widgetType === 'visualise',
    );
    record.plannedVisualise = planned.map((outline) => outline.title);
    stageId = snapshot.stageId;
    record.stageId = stageId;
    if (!stageId) throw new Error(`no classroom (state ${snapshot.state})`);
    const doc = await getJson(page, `/api/stages/${stageId}`);
    scenes = doc.body?.scenes ?? doc.body?.document?.scenes ?? [];
    record.scenes = scenes.map((scene) => ({
      title: scene.title,
      type: scene.type,
      widgetType: scene.content?.widgetType,
      actions: scene.actions?.length ?? 0,
    }));
    const made = scenes.filter(isVisual);
    record.visualiseMade = made.map((scene) => ({
      title: scene.title,
      steps: scene.content?.widgetConfig?.steps?.length ?? 0,
      duration: scene.content?.widgetConfig?.duration,
      checkerErrors: scene.content?.widgetConfig?.errors,
      htmlBytes: scene.content?.html?.length ?? 0,
      actions: (scene.actions ?? []).map((action) => action.type),
    }));
    if (planned.length === 0) record.notes.push('the outline did not plan a Visualise scene');
    if (planned.length > made.length) {
      record.notes.push('a planned Visualise scene was not made (it fell back to another type)');
    }
    record.ok = snapshot.state === 'completed' && scenes.length > 0;
  });

  if (stageId) {
    await part('2. play the planned Visualise scene', async (record) => {
      await page.goto(`${BASE}/classroom/${stageId}`, { timeout: 10 * MINUTE });
      await page
        .getByTestId('scene-title')
        .first()
        .waitFor({ state: 'attached', timeout: 5 * MINUTE });
      await shot(page, '10-classroom');
      const index = scenes.findIndex(isVisual);
      if (index < 0) {
        record.notes.push('no Visualise scene in the classroom to play');
        record.skipped = true;
        record.ok = true;
        return;
      }
      await page.locator('[data-testid="scene-item"]').nth(index).dispatchEvent('click');
      await sleep(4000);
      await shot(page, '11-visual-scene');
      await playScene(page, '12-visual-playing', 40);
      record.ok = true;
    });

    await part('3. Visualise this slide', async (record) => {
      await page.goto(`${BASE}/classroom/${stageId}`, { timeout: 10 * MINUTE });
      await page
        .getByTestId('scene-title')
        .first()
        .waitFor({ state: 'attached', timeout: 5 * MINUTE });
      const anchorIndex = Math.max(
        0,
        scenes.findIndex((scene) => scene.type === 'slide'),
      );
      const anchor = scenes[anchorIndex];
      record.anchor = anchor?.title;
      await page.locator('[data-testid="scene-item"]').nth(anchorIndex).dispatchEvent('click');
      await sleep(3000);
      await shot(page, '19-slide-before');
      const button = page.getByTestId('classroom-visualise');
      await button.click();
      await sleep(3000);
      await shot(page, '20-visualise-started');
      record.buttonText = (await button.innerText().catch(() => '')).trim();
      const jobs = await getJson(page, `/api/visualise/scenes?stageId=${stageId}`);
      record.jobsAfterTap = jobs.body?.jobs;
      if (!jobs.body?.jobs?.length) {
        record.notes.push('no job was started (the board dialog may have opened instead)');
        await shot(page, '21-no-job');
        return;
      }

      const ready = page.getByText(/is ready/i).first();
      const deadline = Date.now() + 30 * MINUTE;
      let lastStatus = '';
      while (Date.now() < deadline) {
        if (await ready.isVisible().catch(() => false)) break;
        const now = await getJson(page, `/api/visualise/scenes?stageId=${stageId}`);
        const status = (now.body?.jobs ?? []).map((job) => job.status).join(',');
        if (status !== lastStatus) log(`jobs: ${status || '(none left)'}`);
        lastStatus = status;
        if (!status.includes('making') && !(await ready.isVisible().catch(() => false))) {
          await sleep(8000);
          if (await ready.isVisible().catch(() => false)) break;
          if (!status) break;
        }
        await sleep(10_000);
      }
      await shot(page, '22-visualise-notice');
      record.noticeShown = await ready.isVisible().catch(() => false);
      const failed = await page
        .getByText(/couldn.t make your visual/i)
        .first()
        .isVisible()
        .catch(() => false);
      record.failureShown = failed;
      if (!record.noticeShown) {
        record.notes.push(failed ? 'the video failed' : 'no "ready" notice appeared');
        return;
      }

      // The scene is placed right after the slide, and saved to the server.
      await sleep(5000);
      const doc = await getJson(page, `/api/stages/${stageId}`);
      const after = doc.body?.scenes ?? doc.body?.document?.scenes ?? [];
      const anchorAt = after.findIndex((scene) => scene.id === anchor?.id);
      const placed = after[anchorAt + 1];
      record.placedAfterSlide = isVisual(placed) && String(placed?.id).startsWith('visual_');
      record.savedScenes = after.length;
      record.placed = placed && {
        title: placed.title,
        steps: placed.content?.widgetConfig?.steps?.length ?? 0,
        duration: placed.content?.widgetConfig?.duration,
        checkerErrors: placed.content?.widgetConfig?.errors,
      };

      await page
        .getByRole('button', { name: /watch now/i })
        .first()
        .click()
        .catch(() => {});
      await sleep(4000);
      await shot(page, '23-watch-now');
      await playScene(page, '24-made-video-playing', 40);
      record.ok = record.placedAfterSlide === true;
      if (!record.placedAfterSlide)
        record.notes.push('the video was not saved right after the slide');
    });
  }

  await writeFile(join(OUT, 'browser-console.txt'), consoleLines.join('\n') + '\n');
  await context.close();
  await browser.close();

  summary.finishedAt = new Date().toISOString();
  summary.ok = Object.values(summary.parts).every((record) => record.ok);
  await writeFile(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  const lines = [
    `# Visualise live run: ${summary.ok ? 'PASS' : 'FAIL'}`,
    '',
    `Topic: ${TOPIC}`,
    `Videos enabled: ${summary.videosEnabled}`,
    '',
    ...Object.entries(summary.parts).flatMap(([name, record]) => [
      `## ${name}: ${record.ok ? 'PASS' : 'FAIL'}${record.skipped ? ' (skipped)' : ''}`,
      ...(record.error
        ? [
            `- error: ${typeof record.error === 'string' ? record.error : JSON.stringify(record.error)}`,
          ]
        : []),
      ...record.notes.map((note) => `- ${note}`),
      '',
    ]),
  ];
  await writeFile(join(OUT, 'summary.md'), lines.join('\n'));
  log(`done: ${summary.ok ? 'PASS' : 'FAIL'}`);
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch(async (error) => {
  console.error(error);
  summary.fatal = error instanceof Error ? error.message : String(error);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2)).catch(() => {});
  process.exitCode = 1;
});
