import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  createServiceChecker,
  RenderServiceCheckError,
} from '@/lib/visualise/video/service-checker';

const PAGE = '<!doctype html><html><body><div data-composition-id="main"></div></body></html>';

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('render service checker', () => {
  it('sends the page and moments to /visualise/check and reads the findings', async () => {
    const calls: { url: string; body: unknown; client: string | null }[] = [];
    const checker = createServiceChecker({
      url: 'http://render-service:9000/',
      identity: 'user-1',
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          body: JSON.parse(String(init?.body)),
          client: new Headers(init?.headers).get('x-openmaic-client'),
        });
        return reply(200, {
          report: {
            runtime: {
              findings: [
                {
                  code: 'console_warning',
                  severity: 'warning',
                  selector: '[data-composition-id]',
                  message: 'label_overlap at 4s: the label "Coil" lies across the line #s1-wire.',
                },
              ],
            },
          },
        });
      },
    });
    const findings = await checker.check(PAGE, [2, 4]);
    expect(calls).toEqual([
      {
        url: 'http://render-service:9000/visualise/check',
        body: { version: 1, html: PAGE, seconds: [2, 4] },
        client: 'user-1',
      },
    ]);
    expect(findings[0]).toMatchObject({ code: 'label_overlap', severity: 'error', time: 4 });
    expect(checker.assets.gsapJs).toBe('assets/gsap.min.js');
  });

  it('returns one image per moment from /visualise/snapshot', async () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const checker = createServiceChecker({
      url: 'http://render-service:9000',
      fetch: async () =>
        reply(200, {
          images: [Buffer.from(png).toString('base64'), Buffer.from(png).toString('base64')],
        }),
    });
    const images = await checker.snapshot(PAGE, [1, 2]);
    expect(images.map((i) => [...i])).toEqual([[...png], [...png]]);
  });

  it('waits and asks again while the service is busy, then gives up with the reason', async () => {
    const waits: number[] = [];
    let calls = 0;
    const busy = createServiceChecker({
      url: 'http://render-service:9000',
      attempts: 3,
      wait: async (ms) => {
        waits.push(ms);
      },
      fetch: async () => {
        calls++;
        return calls < 3
          ? reply(429, { error: 'busy', reason: 'capacity_busy' })
          : reply(200, { report: {} });
      },
    });
    await busy.check(PAGE, [1]);
    expect(waits).toEqual([2000, 4000]);

    const broken = createServiceChecker({
      url: 'http://render-service:9000',
      fetch: async () => reply(504, { error: 'Visualise check exceeded the deadline' }),
    });
    await expect(broken.check(PAGE, [1])).rejects.toThrow(RenderServiceCheckError);
    await expect(broken.check(PAGE, [1])).rejects.toThrow(/504.*deadline/);
  });

  it('turns a page refused for reaching the network into an error the model fixes', async () => {
    const checker = createServiceChecker({
      url: 'http://render-service:9000',
      fetch: async () =>
        reply(422, {
          code: 'network_reach',
          error: 'the page holds a network API (fetch(); a Visualise page loads nothing',
        }),
    });
    const findings = await checker.check(PAGE, [1]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: 'error', code: 'network_reach' });
    expect(findings[0].message).toMatch(/network API.*Remove it/);
  });

  it('refuses a snapshot reply with the wrong number of frames', async () => {
    const checker = createServiceChecker({
      url: 'http://render-service:9000',
      fetch: async () => reply(200, { images: ['iVBO'] }),
    });
    await expect(checker.snapshot(PAGE, [1, 2])).rejects.toThrow(/wrong frames/);
  });
});
