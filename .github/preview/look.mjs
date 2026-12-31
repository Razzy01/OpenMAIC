// Looks around the Visualise page of the running preview app (no tunnel
// needed): makes a video, watches it, and saves screenshots and a log under
// $OUT_DIR/look for the run's preview-logs artifact.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const BASE = 'http://localhost:3000';
const DIR = join(process.env.OUT_DIR ?? 'preview', 'look');
const TOPIC = process.env.LOOK_TOPIC || 'how osmosis works';
mkdirSync(DIR, { recursive: true });

const lines = [];
const log = (line) => {
  const stamped = `${new Date().toISOString().slice(11, 19)} ${line}`;
  lines.push(stamped);
  console.log(stamped);
  writeFileSync(join(DIR, 'look.log'), lines.join('\n') + '\n');
};
const id = (testId) => `[data-testid="${testId}"]`;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  locale: 'en-US',
});
const page = await context.newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') log(`console error: ${msg.text().slice(0, 300)}`);
});
page.on('pageerror', (error) => log(`page error: ${String(error).slice(0, 300)}`));
const shot = async (name, options = {}) => {
  await page.screenshot({ path: join(DIR, `${name}.png`), ...options });
  log(`saved ${name}.png`);
};
const text = async (selector) =>
  (
    await page
      .locator(selector)
      .first()
      .innerText()
      .catch(() => '(none)')
  ).replace(/\s+/g, ' ');

try {
  await page.goto(`${BASE}/workspace?view=visualise`, {
    waitUntil: 'load',
    timeout: 120_000,
  });
  await page.waitForSelector(id('workspace-visualise-page'), { timeout: 60_000 });
  const listLoaded = await page
    .waitForFunction(
      (sel) => !document.querySelector(sel)?.querySelector('.animate-spin'),
      id('visualise-my-videos'),
      { timeout: 30_000 },
    )
    .then(() => true)
    .catch(() => false);
  log(`My videos loaded: ${listLoaded} -> ${await text(id('visualise-my-videos'))}`);
  await shot('01-empty');

  await page.fill(id('workspace-visualise-topic'), TOPIC);
  await page.press(id('workspace-visualise-topic'), 'Enter');
  await page.waitForTimeout(4000);
  log(`thread: ${await text(id('visualise-thread'))}`);
  await shot('02-making');

  // A video takes some minutes; a failure shows as an alert in the thread.
  const outcome = await Promise.race([
    page.waitForSelector(id('visualise-film-play'), { timeout: 25 * 60_000 }).then(() => 'ready'),
    page
      .waitForSelector(`${id('visualise-thread')} [role="alert"]`, { timeout: 25 * 60_000 })
      .then(() => 'failed'),
  ]).catch(() => 'timed out');
  log(`video: ${outcome}; thread: ${await text(id('visualise-thread'))}`);
  log(`stage: ${await text(id('visualise-stage'))}`);
  await shot('03-ready');

  if (outcome === 'ready') {
    await page.waitForTimeout(20_000);
    log(`caption: ${await text(id('visualise-film-caption'))}`);
    await shot('04-playing');
    const ended = await page
      .waitForSelector(id('visualise-film-end'), { timeout: 6 * 60_000 })
      .then(() => true)
      .catch(() => false);
    log(`end screen: ${ended} -> ${await text(id('visualise-film-end'))}`);
    await shot('05-end');
  }

  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(3000);
  log(`after reload, My videos: ${await text(id('visualise-my-videos'))}`);
  await shot('06-after-reload');

  const firstVideo = page.locator(`${id('visualise-my-videos')} li button`).first();
  if (await firstVideo.count()) {
    await firstVideo.click();
    await page.waitForTimeout(8000);
    await shot('07-replay-from-list');
  }

  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(2000);
  await shot('08-phone-top');
  await shot('09-phone-full', { fullPage: true });
} catch (error) {
  log(`stopped: ${String(error).slice(0, 500)}`);
  await shot('99-stopped').catch(() => undefined);
} finally {
  await browser.close();
}
