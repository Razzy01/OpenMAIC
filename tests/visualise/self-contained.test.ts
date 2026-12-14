import { afterEach, describe, expect, it, vi } from 'vitest';

import { isVisualisePage, selfContainedVisualisePage } from '@/lib/visualise/self-contained';

const FILES: Record<string, string | Uint8Array> = {
  '/vendor/gsap.min.js': 'window.gsap={v:1};/* a "</script>" inside */',
  '/vendor/k/katex.min.js': 'window.katex={};',
  '/vendor/k/katex.min.css':
    '@font-face{font-family:KaTeX_Main;src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2"),url(fonts/KaTeX_Main-Regular.woff) format("woff")}.katex{color:red}',
  '/vendor/k/fonts/KaTeX_Main-Regular.woff2': new Uint8Array([1, 2, 3]),
};

function page(extra = '') {
  return `<!doctype html><html><head>
<link rel="stylesheet" href="/vendor/k/katex.min.css" />
<script data-openmaic-katex="2" src="/vendor/k/katex.min.js"></script>
<script src="/vendor/gsap.min.js"></script>
<script src="https://cdn.example.com/other.js"></script>${extra}
</head><body><div id="root" data-composition-id="main"></div></body></html>`;
}

afterEach(() => vi.unstubAllGlobals());

describe('self-contained Visualise pages', () => {
  it('writes the app’s own scripts, stylesheet and fonts into the page', async () => {
    const fetch = vi.fn(async (url: string) => {
      const body = FILES[url];
      if (body === undefined) return new Response(null, { status: 404 });
      return new Response(body as BodyInit);
    });
    vi.stubGlobal('fetch', fetch);
    const html = await selfContainedVisualisePage(page());

    // No own-origin loads left; another site's script is not ours to fetch.
    expect(html).not.toContain('src="/vendor/');
    expect(html).not.toContain('href="/vendor/');
    expect(html).toContain('https://cdn.example.com/other.js');
    expect(html).toContain('window.gsap={v:1}');
    expect(html).toContain('window.katex={}');
    // An inline script cannot be ended early by its own text.
    expect(html).toContain('a "<\\/script>" inside');
    // The font is carried in the page, its other formats dropped.
    expect(html).toContain('src:url(data:font/woff2;base64,AQID) format("woff2")');
    expect(html).not.toContain('KaTeX_Main-Regular.woff)');
    expect(html).toContain('.katex{color:red}');
  });

  it('keeps a tag whose file cannot be fetched', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    const html = await selfContainedVisualisePage(
      page('\n<script src="/vendor/missing.js"></script>'),
    );
    expect(html).toContain('<script src="/vendor/missing.js"></script>');
  });

  it('knows a video page by its HyperFrames root', () => {
    expect(isVisualisePage(page())).toBe(true);
    expect(isVisualisePage('<html><body>a simulation</body></html>')).toBe(false);
    expect(isVisualisePage(undefined)).toBe(false);
  });
});
