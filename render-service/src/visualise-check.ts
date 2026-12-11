/**
 * Visualise checks: the app's explainer-video generator sends one generated
 * HyperFrames page and asks either for the `hyperframes check` report (layout,
 * motion, contrast and its own label audit) or for still frames at given
 * seconds, which an image model reviews.
 *
 * The page is model-written, so it is untrusted. KaTeX (with its fonts) and
 * GSAP are written into the page itself, so it needs no file at all and gets
 * the strictest policy: nothing loads from anywhere, no network, no forms, no
 * frames. It runs in a fresh scratch folder, and the CLI runs with a minimal
 * environment. This is the same pinned CLI the app's eval runner uses, so a
 * check here reports exactly what a check in development reports.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { katexPreviewStylesheet, resolveKatexDistDirectory } from './preview-katex.js';
import { injectUntrustedHtmlCsp, UNTRUSTED_HTML_CSP } from './untrusted-html-csp.js';

export interface VisualiseRequest {
  /** The whole page, as the generator built it (assets under `assets/`). */
  html: string;
  /** Moments to check or to photograph, in seconds. */
  seconds: number[];
  signal: AbortSignal;
  /** Wall-clock budget left for this request. */
  deadlineMs: number;
}

export interface VisualiseChecker {
  /** The parsed JSON report of `hyperframes check --json`. */
  check(request: VisualiseRequest): Promise<unknown>;
  /** One PNG per second asked for, in order. */
  snapshot(request: VisualiseRequest): Promise<Uint8Array[]>;
}

/** Thrown for a request the checker cannot serve as asked (→ HTTP 400). */
export class VisualiseRequestError extends Error {}

/** Thrown when the CLI produced no usable output (→ HTTP 500). */
export class VisualiseCheckError extends Error {}

export const VISUALISE_MAX_SECONDS = 60;
export const VISUALISE_MAX_TIME = 600;

/** A request body, or the reason it is unusable. */
export function parseVisualisePayload(value: unknown): { html: string; seconds: number[] } | string {
  if (!value || typeof value !== 'object') return 'Expected a JSON object';
  const body = value as Record<string, unknown>;
  if (body.version !== 1) return 'Unsupported visualise payload version';
  if (typeof body.html !== 'string' || !body.html.trim()) return 'html must be a non-empty string';
  if (!/<html[\s>]/i.test(body.html) || !/data-composition-id=/.test(body.html)) {
    return 'html must be a whole HyperFrames page';
  }
  const seconds = body.seconds;
  // A check may leave them out (the CLI then samples evenly); a snapshot may not.
  if (!Array.isArray(seconds) || seconds.length > VISUALISE_MAX_SECONDS) {
    return `seconds must list up to ${VISUALISE_MAX_SECONDS} moments`;
  }
  if (!seconds.every((s) => typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= VISUALISE_MAX_TIME)) {
    return `every second must be a number from 0 to ${VISUALISE_MAX_TIME}`;
  }
  return { html: body.html, seconds: seconds as number[] };
}

const require = createRequire(import.meta.url);

/** The pinned CLI's entry, run with this Node (never npx, never a newer CLI). */
function cliEntry(): string {
  return path.join(path.dirname(require.resolve('hyperframes/package.json')), 'bin', 'hyperframes.mjs');
}

/** Only what the CLI needs: no app secrets reach a process that runs untrusted pages. */
function cliEnvironment(): NodeJS.ProcessEnv {
  const keep = [
    'PATH',
    'HOME',
    'LANG',
    'TMPDIR',
    'PRODUCER_HEADLESS_SHELL_PATH',
    'HYPERFRAMES_BROWSER_PATH',
    'PUPPETEER_EXECUTABLE_PATH',
    'PRODUCER_BROWSER_GPU_MODE',
  ];
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', CI: '1' };
  for (const name of keep) if (process.env[name]) env[name] = process.env[name];
  // The service's own Chromium; the CLI would otherwise look for (or fetch) its own.
  if (!env.HYPERFRAMES_BROWSER_PATH && env.PRODUCER_HEADLESS_SHELL_PATH) {
    env.HYPERFRAMES_BROWSER_PATH = env.PRODUCER_HEADLESS_SHELL_PATH;
  }
  return env;
}

let libraries: { katexCss: string; katexJs: string; gsapJs: string } | undefined;

/** Library text safe inside an inline <script>. */
const inlineScript = (code: string) => `<script>${code.replace(/<\/script/gi, '<\\/script')}</script>`;

/**
 * The page with its three library references (assets/katex/katex.min.css,
 * assets/katex/katex.min.js, assets/gsap.min.js) replaced by the libraries
 * themselves, KaTeX's fonts inlined as data URLs.
 */
export function inlineLibraries(html: string): string {
  libraries ??= {
    katexCss: katexPreviewStylesheet(),
    katexJs: readFileSync(path.join(resolveKatexDistDirectory(), 'katex.min.js'), 'utf8'),
    gsapJs: readFileSync(require.resolve('gsap/dist/gsap.min.js'), 'utf8'),
  };
  const lib = libraries;
  return html
    .replace(/<link\b[^>]*href=["']assets\/katex\/katex\.min\.css["'][^>]*>/gi, () => `<style>${lib.katexCss}</style>`)
    .replace(/<script\b[^>]*src=["']assets\/katex\/katex\.min\.js["'][^>]*>\s*<\/script>/gi, () => inlineScript(lib.katexJs))
    .replace(/<script\b[^>]*src=["']assets\/gsap\.min\.js["'][^>]*>\s*<\/script>/gi, () => inlineScript(lib.gsapJs));
}

export interface CliVisualiseCheckerOptions {
  /** Where scratch folders go; defaults to the OS temp dir. */
  tmpDir?: string;
  /** Overridable in tests. */
  runCli?: (args: string[], cwd: string, signal: AbortSignal, timeoutMs: number) => Promise<string>;
}

function defaultRunCli(args: string[], cwd: string, signal: AbortSignal, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [cliEntry(), ...args],
      { cwd, env: cliEnvironment(), signal, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        // `check` exits non-zero when it finds errors; its JSON is still on stdout.
        if (error && !(stdout && !signal.aborted && !(error as { killed?: boolean }).killed)) {
          reject(signal.aborted ? (signal.reason ?? error) : error);
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

export class CliVisualiseChecker implements VisualiseChecker {
  private readonly tmpDir: string;
  private readonly runCli: NonNullable<CliVisualiseCheckerOptions['runCli']>;

  constructor(options: CliVisualiseCheckerOptions = {}) {
    this.tmpDir = options.tmpDir ?? os.tmpdir();
    this.runCli = options.runCli ?? defaultRunCli;
  }

  async check(request: VisualiseRequest): Promise<unknown> {
    return this.inFolder(request, async (dir) => {
      const at = request.seconds.length ? ['--at', request.seconds.join(',')] : [];
      const raw = await this.runCli(
        ['check', '--json', ...at],
        dir,
        request.signal,
        request.deadlineMs,
      );
      try {
        return JSON.parse(raw.slice(raw.indexOf('{')));
      } catch {
        throw new VisualiseCheckError('hyperframes check returned no JSON report');
      }
    });
  }

  async snapshot(request: VisualiseRequest): Promise<Uint8Array[]> {
    if (!request.seconds.length) throw new VisualiseRequestError('a snapshot needs at least one moment');
    return this.inFolder(request, async (dir) => {
      await this.runCli(
        ['snapshot', '--at', request.seconds.join(','), '--no-end', '--describe', 'false', '-o', 'shots'],
        dir,
        request.signal,
        request.deadlineMs,
      );
      const shots = path.join(dir, 'shots');
      const files = (await readdir(shots).catch(() => [] as string[])).filter((f) => f.endsWith('.png')).sort();
      if (files.length !== request.seconds.length) {
        throw new VisualiseCheckError(`hyperframes snapshot made ${files.length} of ${request.seconds.length} frames`);
      }
      return Promise.all(files.map((f) => readFile(path.join(shots, f))));
    });
  }

  /** A fresh folder holding only the hardened, self-contained page; removed afterwards. */
  private async inFolder<T>(request: VisualiseRequest, work: (dir: string) => Promise<T>): Promise<T> {
    await mkdir(this.tmpDir, { recursive: true });
    const dir = await mkdtemp(path.join(this.tmpDir, 'visualise-'));
    try {
      const page = injectUntrustedHtmlCsp(inlineLibraries(request.html), UNTRUSTED_HTML_CSP);
      await writeFile(path.join(dir, 'index.html'), page);
      request.signal.throwIfAborted();
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
