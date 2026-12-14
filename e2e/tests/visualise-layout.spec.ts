import { buildPage, CLASSROOM_ASSETS } from '@/lib/visualise/video/page';
import { timeScript, type VideoScript } from '@/lib/visualise/video/script';
import { test, expect } from '../fixtures/base';

/**
 * The layout pass every Visualise diagram runs: in a real browser, a label
 * drawn across a line moves clear of it, and an equation too wide for the svg
 * box around it shrinks until it fits, whatever the drawing is about.
 */
const SCRIPT: VideoScript = {
  title: 'Layout',
  idea: 'Labels and equations stay readable.',
  kind: 'diagram',
  scenes: [
    {
      title: 'A labelled wire',
      picture: 'A wire with its label, and an equation beside it.',
      steps: [
        { say: 'Here is a wire carrying a current from left to right.', show: 'the wire' },
        { say: 'Its label names the current flowing along it.', show: 'the label' },
        { say: 'And this equation gives the force on the wire.', show: 'the equation' },
      ],
    },
  ],
};

const SCENE = {
  css: `#s1-eqbox { font-size: 56px; }`,
  html: `<svg id="s1-svg" viewBox="0 0 1920 1080" style="position:absolute;inset:0;width:1920px;height:1080px">
  <line id="s1-wire" x1="300" y1="540" x2="1300" y2="540" stroke="#022B42" stroke-width="6" />
  <text id="s1-label" x="700" y="552" font-size="40" fill="#022B42">Current I</text>
  <foreignObject id="s1-fo" x="1400" y="400" width="300" height="160">
    <div id="s1-eqbox" data-tex="F = B \\times I \\times L \\times \\sin\\theta"></div>
  </foreignObject>
</svg>`,
  js: `appear('#s1-wire', S[0], 'fade');\nappear('#s1-label', S[1], 'fade');\nappear('#s1-eqbox', S[2], 'fade');`,
};

test('labels move off lines and equations fit the box around them', async ({ page }) => {
  const timed = timeScript(SCRIPT);
  const html = buildPage(timed, [SCENE], {
    topic: 'Layout',
    assets: CLASSROOM_ASSETS,
    theme: 'paper',
  });
  // The vendor scripts are served by the app: load the page from its origin.
  await page.goto('/');
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForFunction(() =>
    Boolean((window as never as { __timelines?: { main?: unknown } }).__timelines?.main),
  );

  const result = await page.evaluate(() => {
    const label = document.getElementById('s1-label')!.getBoundingClientRect();
    const wire = document.getElementById('s1-wire')!.getBoundingClientRect();
    const box = document.getElementById('s1-fo')!.getBoundingClientRect();
    const tex = document.querySelector('#s1-eqbox .katex')!.getBoundingClientRect();
    return {
      // The wire is a horizontal line: at most the label's empty margin (its box
      // is taller than its letters) may reach it.
      clear:
        Math.min(label.bottom, wire.bottom) - Math.max(label.top, wire.top) <= label.height * 0.15,
      near: Math.abs((label.top + label.bottom) / 2 - (wire.top + wire.bottom) / 2) < 200,
      fits: tex.right <= box.right + 1 && tex.left >= box.left - 1,
    };
  });
  expect(result).toEqual({ clear: true, near: true, fits: true });
});

const CORNER = {
  css: '',
  html: `<svg id="s1-svg" viewBox="0 0 1920 1080" style="position:absolute;inset:0;width:1920px;height:1080px">
  <rect id="s1-box" x="260" y="260" width="300" height="160" fill="none" stroke="#022B42" stroke-width="5" />
  <text id="s1-name" x="300" y="470" font-size="36" fill="#022B42">A small part</text>
  <polygon id="s1-stray" points="1500,250 1530,265 1500,280" fill="#D93A17" />
</svg>`,
  js: `appear('#s1-box', S[0], 'fade');\nappear('#s1-name', S[1], 'fade');\nappear('#s1-stray', S[2], 'fade');`,
};

test('a drawing in a corner fills the frame, and a stray leftover is hidden', async ({ page }) => {
  const html = buildPage(timeScript(SCRIPT), [CORNER], {
    topic: 'Layout',
    assets: CLASSROOM_ASSETS,
    theme: 'paper',
  });
  await page.goto('/');
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForFunction(() =>
    Boolean((window as never as { __timelines?: { main?: unknown } }).__timelines?.main),
  );

  const result = await page.evaluate(() => {
    const root = document.getElementById('root')!.getBoundingClientRect();
    const k = root.width / 1920;
    const box = document.getElementById('s1-box')!.getBoundingClientRect();
    const name = document.getElementById('s1-name')!.getBoundingClientRect();
    const left = (Math.min(box.left, name.left) - root.left) / k;
    const right = (Math.max(box.right, name.right) - root.left) / k;
    const top = (Math.min(box.top, name.top) - root.top) / k;
    const bottom = (Math.max(box.bottom, name.bottom) - root.top) / k;
    return {
      grown: right - left > 300 * 1.3,
      centred: Math.abs((left + right) / 2 - 960) < 60 && Math.abs((top + bottom) / 2 - 600) < 60,
      strayHidden: getComputedStyle(document.getElementById('s1-stray')!).visibility === 'hidden',
    };
  });
  expect(result).toEqual({ grown: true, centred: true, strayHidden: true });
});

const TWO_LINES = {
  css: `#s1-name { position: absolute; left: 1300px; top: 700px; font-size: 40px; width: 300px; }`,
  html: `<svg id="s1-svg" viewBox="0 0 1920 1080" style="position:absolute;inset:0;width:1920px;height:1080px">
  <rect id="s1-box" x="300" y="300" width="400" height="300" fill="none" stroke="#022B42" stroke-width="5" />
  <text id="s1-tag" x="320" y="660" font-size="36" fill="#022B42">Magnet</text>
</svg>
<div id="s1-name">Split-Ring<br>Commutator</div>`,
  js: `appear('#s1-box', S[0], 'fade');\nappear('#s1-tag', S[1], 'fade');\nappear('#s1-name', S[2], 'fade');`,
};

test('a label on two lines, standing alone, is not reported as overlapping', async ({ page }) => {
  const timed = timeScript(SCRIPT);
  const ends = timed.scenes[0].steps.map((s) => ({ t: s.end - 0.2, n: 1 }));
  const html = buildPage(timed, [TWO_LINES], {
    topic: 'Layout',
    assets: CLASSROOM_ASSETS,
    theme: 'paper',
    audit: ends,
  });
  const warnings: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text());
  });
  await page.goto('/');
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForFunction(() =>
    Boolean((window as never as { __timelines?: { main?: unknown } }).__timelines?.main),
  );
  expect(warnings.filter((w) => w.includes('label_overlap'))).toEqual([]);
});
