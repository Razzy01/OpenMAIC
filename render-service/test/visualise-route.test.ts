import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PreviewGate } from '../src/preview-gate.js';
import { Semaphore } from '../src/semaphore.js';
import { UNTRUSTED_HTML_CSP_MARKER } from '../src/untrusted-html-csp.js';
import {
  CliVisualiseChecker,
  parseVisualisePayload,
  type VisualiseChecker,
  type VisualiseRequest,
} from '../src/visualise-check.js';
import {
  createMemoryArtifactStore,
  createMemoryJobStore,
  succeedingExecutor,
} from './support/fakes.js';

process.env.RENDER_SERVICE_NO_LISTEN = 'true';

type AppDeps = import('../src/main.js').AppDeps;
let createApp: typeof import('../src/main.js').createApp;
let RenderCoordinator: typeof import('../src/render-coordinator.js').RenderCoordinator;

beforeAll(async () => {
  ({ createApp } = await import('../src/main.js'));
  ({ RenderCoordinator } = await import('../src/render-coordinator.js'));
});

afterEach(() => {
  vi.useRealTimers();
});

const PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8" />' +
  '<link rel="stylesheet" href="assets/katex/katex.min.css" />' +
  '<script src="assets/katex/katex.min.js"></script>' +
  '<script src="assets/gsap.min.js"></script></head><body>' +
  '<div id="root" data-composition-id="main" data-duration="10"></div></body></html>';

function makeApp(checker: VisualiseChecker, options: Partial<AppDeps> = {}) {
  const jobs = createMemoryJobStore();
  const artifacts = createMemoryArtifactStore().store;
  const coordinator = new RenderCoordinator(succeedingExecutor, jobs, artifacts);
  return createApp({
    jobs,
    artifacts,
    coordinator,
    extractionGate: new Semaphore(1),
    previewGate: new PreviewGate(8, 2),
    visualiseChecker: checker,
    ...options,
  });
}

function post(path: string, body: unknown, identity = 'visualise-user') {
  return new Request(new URL(path, 'https://example.com'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-openmaic-client': identity },
    body: JSON.stringify(body),
  });
}

const fakeChecker = (overrides: Partial<VisualiseChecker> = {}): VisualiseChecker & { seen: VisualiseRequest[] } => {
  const seen: VisualiseRequest[] = [];
  return {
    seen,
    async check(request) {
      seen.push(request);
      return { ok: true, runtime: { findings: [] } };
    },
    async snapshot(request) {
      seen.push(request);
      return request.seconds.map((s) => new Uint8Array([s]));
    },
    ...overrides,
  };
};

describe('POST /visualise/check and /visualise/snapshot', () => {
  it('returns the check report for the page and moments asked for', async () => {
    const checker = fakeChecker();
    const res = await makeApp(checker).request(post('/visualise/check', { version: 1, html: PAGE, seconds: [1.5, 4] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ report: { ok: true, runtime: { findings: [] } } });
    expect(checker.seen[0].html).toBe(PAGE);
    expect(checker.seen[0].seconds).toEqual([1.5, 4]);
    expect(checker.seen[0].deadlineMs).toBeGreaterThan(0);
  });

  it('returns one base64 PNG per moment for a snapshot', async () => {
    const res = await makeApp(fakeChecker()).request(post('/visualise/snapshot', { version: 1, html: PAGE, seconds: [2, 3] }));
    expect(res.status).toBe(200);
    const { images } = (await res.json()) as { images: string[] };
    expect(images.map((i) => [...Buffer.from(i, 'base64')])).toEqual([[2], [3]]);
  });

  it('refuses a body that is not a whole page with sane moments', async () => {
    const app = makeApp(fakeChecker());
    for (const body of [
      { version: 2, html: PAGE, seconds: [1] },
      { version: 1, html: '<p>hi</p>', seconds: [1] },
      { version: 1, html: PAGE, seconds: [-1] },
      { version: 1, html: PAGE, seconds: Array.from({ length: 61 }, (_, i) => i) },
    ]) {
      const res = await app.request(post('/visualise/check', body));
      expect(res.status).toBe(400);
    }
    expect(parseVisualisePayload({ version: 1, html: PAGE, seconds: [] })).toEqual({ html: PAGE, seconds: [] });
  });

  it('refuses a body over the size limit before reading it', async () => {
    const checker = fakeChecker();
    const res = await makeApp(checker, { visualiseMaxJsonBytes: 100 }).request(
      post('/visualise/check', { version: 1, html: PAGE + ' '.repeat(200), seconds: [1] }),
    );
    expect(res.status).toBe(413);
    expect(checker.seen).toEqual([]);
  });

  it('answers 504 when the check runs past its deadline', async () => {
    const slow = fakeChecker({
      check: (request) =>
        new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(request.signal.reason));
        }),
    });
    const res = await makeApp(slow, { visualiseDeadlineMs: 50 }).request(
      post('/visualise/check', { version: 1, html: PAGE, seconds: [1] }),
    );
    expect(res.status).toBe(504);
  });

  it('is unavailable in resource mode, like previews', async () => {
    const res = await makeApp(fakeChecker(), { resourceMode: true }).request(
      post('/visualise/check', { version: 1, html: PAGE, seconds: [1] }),
    );
    expect(res.status).toBe(503);
  });
});

describe('CliVisualiseChecker', () => {
  it('runs the CLI on the hardened page with KaTeX and GSAP inside it, then removes the folder', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'visualise-test-'));
    let seenDir = '';
    let page = '';
    let files: string[] = [];
    const checker = new CliVisualiseChecker({
      tmpDir,
      runCli: async (args, cwd) => {
        seenDir = cwd;
        page = await readFile(path.join(cwd, 'index.html'), 'utf8');
        files = (await readdir(cwd)).sort();
        expect(args).toEqual(['check', '--json', '--at', '1,2']);
        return 'note\n{"ok":false,"runtime":{"findings":[]}}';
      },
    });
    const report = await checker.check({ html: PAGE, seconds: [1, 2], signal: new AbortController().signal, deadlineMs: 1000 });
    expect(report).toEqual({ ok: false, runtime: { findings: [] } });
    expect(page).toContain(UNTRUSTED_HTML_CSP_MARKER);
    expect(page).toContain("connect-src 'none'");
    // Nothing is loaded from anywhere: the libraries are in the page, KaTeX's fonts as data URLs.
    expect(files).toEqual(['index.html']);
    expect(page).not.toMatch(/assets\//);
    expect(page).not.toContain("'self'");
    expect(page.length).toBeGreaterThan(100_000);
    expect(page).toContain('gsap');
    expect(page).toContain('katex');
    expect(page).toContain('data:font/woff2;base64,');
    expect(existsSync(seenDir)).toBe(false);
  });

  it('collects the snapshot frames in order and insists on one per moment', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'visualise-test-'));
    const runCli = async (_args: string[], cwd: string) => {
      await mkdir(path.join(cwd, 'shots'), { recursive: true });
      await writeFile(path.join(cwd, 'shots', 'frame-01.png'), Buffer.from([2]));
      await writeFile(path.join(cwd, 'shots', 'frame-00.png'), Buffer.from([1]));
      return '';
    };
    const checker = new CliVisualiseChecker({ tmpDir, runCli });
    const signal = new AbortController().signal;
    const frames = await checker.snapshot({ html: PAGE, seconds: [1, 2], signal, deadlineMs: 1000 });
    expect(frames.map((f) => [...f])).toEqual([[1], [2]]);
    await expect(checker.snapshot({ html: PAGE, seconds: [1, 2, 3], signal, deadlineMs: 1000 })).rejects.toThrow(
      /2 of 3 frames/,
    );
  });
});
