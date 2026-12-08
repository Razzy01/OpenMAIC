/**
 * A VideoChecker that runs the HyperFrames CLI on this machine: each page is
 * written to a fresh temporary folder with KaTeX and GSAP copied beside it (no
 * network), then `hyperframes check` / `snapshot` run there. Used by the eval
 * runner and development; production moves these two calls to the render
 * service (stage 2) behind the same interface.
 */
import 'server-only';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { parseFindings } from './findings';
import { inkShare } from './frames';
import type { VideoChecker } from './generate';
import type { PageAssets } from './page';

const run = promisify(execFile);
const CLI_TIMEOUT_MS = 300_000;

export const LOCAL_ASSETS: PageAssets = {
  katexCss: 'assets/katex/katex.min.css',
  katexJs: 'assets/katex/katex.min.js',
  gsapJs: 'assets/gsap.min.js',
};

async function preparePage(html: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'visualise-'));
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  const katexDist = path.dirname(require.resolve('katex/dist/katex.min.js'));
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await cp(katexDist, path.join(dir, 'assets/katex'), { recursive: true });
  await cp(path.join(process.cwd(), 'public/vendor/gsap.min.js'), path.join(dir, 'assets/gsap.min.js'));
  await writeFile(path.join(dir, 'index.html'), html);
  return dir;
}

/**
 * The project's own pinned HyperFrames CLI. Not `npx`: the page folder is
 * outside the project, where npx would fetch whatever version is newest.
 */
const HYPERFRAMES_BIN = path.join(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'hyperframes.cmd' : 'hyperframes',
);

async function hyperframes(dir: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run(HYPERFRAMES_BIN, args, {
      shell: process.platform === 'win32',
      cwd: dir,
      maxBuffer: 32 * 1024 * 1024,
      timeout: CLI_TIMEOUT_MS,
    });
    return stdout;
  } catch (error) {
    // `check` exits non-zero when it finds errors; its JSON is still on stdout.
    const stdout = (error as { stdout?: string }).stdout;
    if (stdout) return stdout;
    throw error;
  }
}

export interface CliCheckerOptions {
  /** Keep each page's folder (and its check output) under this directory. */
  keepIn?: string;
}

export function createCliChecker(options: CliCheckerOptions = {}): VideoChecker {
  let count = 0;
  const finish = async (dir: string, label: string) => {
    if (options.keepIn) {
      const target = path.join(options.keepIn, `${String(++count).padStart(2, '0')}-${label}`);
      await mkdir(options.keepIn, { recursive: true });
      await cp(dir, target, { recursive: true, filter: (src) => !src.includes(`${path.sep}assets`) });
    }
    await rm(dir, { recursive: true, force: true });
  };
  return {
    assets: LOCAL_ASSETS,
    async check(html, seconds) {
      const dir = await preparePage(html);
      try {
        // Its own samples are spread evenly; ours add the end of every step,
        // when each picture is complete (a late caption can fall between theirs).
        const at = seconds?.length ? ['--at', seconds.join(',')] : [];
        const raw = await hyperframes(dir, ['check', '--json', ...at]);
        await writeFile(path.join(dir, 'check.json'), raw);
        return parseFindings(raw);
      } finally {
        await finish(dir, 'check');
      }
    },
    snapshot: (html, seconds) => shoot(html, seconds, 'snapshot'),
    async frames(html, seconds) {
      const images = await shoot(html, seconds, 'frames');
      return Promise.all(images.map(pngInkShare));
    },
  };

  async function shoot(html: string, seconds: number[], label: string): Promise<Uint8Array[]> {
    const dir = await preparePage(html);
    try {
      await hyperframes(dir, ['snapshot', '--at', seconds.join(','), '--no-end', '--describe', 'false', '-o', 'shots']);
      const files = (await readdir(path.join(dir, 'shots'))).filter((f) => f.endsWith('.png')).sort();
      return await Promise.all(files.map((f) => readFile(path.join(dir, 'shots', f))));
    } finally {
      await finish(dir, label);
    }
  }
}

async function pngInkShare(png: Uint8Array): Promise<number> {
  const { default: sharp } = await import('sharp');
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return inkShare({ width: info.width, height: info.height, channels: info.channels, data });
}
