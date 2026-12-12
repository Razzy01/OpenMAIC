/**
 * A VideoChecker that sends each page to the render service, which runs the
 * same pinned HyperFrames CLI as the development checker (cli-checker) inside
 * its sandbox: `POST /visualise/check` and `POST /visualise/snapshot`. This is
 * what the app uses in production; nothing runs Chromium in the Next.js server.
 */
import 'server-only';

import { getRenderServiceUrl } from '@/lib/server/render-service';

import { parseFindings } from './findings';
import type { VideoChecker } from './generate';
import { LOCAL_ASSETS } from './page';
import { pngInkShare } from './png-ink';

/** A check of a whole video can take minutes; give the service its full deadline. */
const REQUEST_TIMEOUT_MS = 5 * 60_000;

export interface ServiceCheckerOptions {
  /** The render service's base URL, e.g. http://render-service:9000. */
  url: string;
  /** Admission identity (the render service caps concurrent checks per identity). */
  identity?: string;
  /** Tries when the service is busy (HTTP 429); waits grow between them. */
  attempts?: number;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

export class RenderServiceCheckError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function createServiceChecker(options: ServiceCheckerOptions): VideoChecker {
  const base = options.url.replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const attempts = options.attempts ?? 6;
  const wait =
    options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  /** The service refused the page because it could reach the network: the model must fix it. */
  class NetworkReach extends Error {}

  async function post(
    path: string,
    html: string,
    seconds: number[],
  ): Promise<Record<string, unknown>> {
    const body = JSON.stringify({ version: 1, html, seconds });
    for (let attempt = 1; ; attempt++) {
      const signals = [AbortSignal.timeout(REQUEST_TIMEOUT_MS), options.signal].filter(
        Boolean,
      ) as AbortSignal[];
      const response = await doFetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-openmaic-client': options.identity ?? 'visualise',
        },
        body,
        signal: AbortSignal.any(signals),
      });
      const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (response.ok) return json;
      // Busy: every slot is taken. Wait and ask again rather than fail the video.
      if (response.status === 429 && attempt < attempts) {
        await wait(Math.min(20_000, 2_000 * 2 ** (attempt - 1)));
        continue;
      }
      const reason = typeof json.error === 'string' ? json.error : response.statusText;
      if (response.status === 422 && json.code === 'network_reach') throw new NetworkReach(reason);
      throw new RenderServiceCheckError(
        `render service ${path} failed (${response.status}): ${reason}`,
        response.status,
      );
    }
  }

  async function snapshot(html: string, seconds: number[]): Promise<Uint8Array[]> {
    const { images } = await post('/visualise/snapshot', html, seconds);
    if (
      !Array.isArray(images) ||
      images.length !== seconds.length ||
      !images.every((i) => typeof i === 'string')
    ) {
      throw new RenderServiceCheckError(
        'render service /visualise/snapshot returned the wrong frames',
      );
    }
    return images.map((image) => new Uint8Array(Buffer.from(image as string, 'base64')));
  }

  return {
    assets: LOCAL_ASSETS,
    async check(html, seconds) {
      let report: unknown;
      try {
        ({ report } = await post('/visualise/check', html, seconds ?? []));
      } catch (error) {
        if (!(error instanceof NetworkReach)) throw error;
        const message = `${error.message}. Remove it: the page draws everything itself and uses only the ready-made moves.`;
        return [
          {
            severity: 'error',
            code: 'network_reach',
            message,
            raw: JSON.stringify({ code: 'network_reach', message }),
          },
        ];
      }
      if (!report || typeof report !== 'object') {
        throw new RenderServiceCheckError('render service /visualise/check returned no report');
      }
      return parseFindings(JSON.stringify(report));
    },
    snapshot,
    async frames(html, seconds) {
      return Promise.all((await snapshot(html, seconds)).map(pngInkShare));
    },
  };
}

/** The production checker when the render service is configured, else null. */
export function renderServiceChecker(identity?: string, signal?: AbortSignal): VideoChecker | null {
  const url = getRenderServiceUrl();
  return url ? createServiceChecker({ url, identity, signal }) : null;
}
