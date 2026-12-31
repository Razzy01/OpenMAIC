/**
 * A Visualise video page that needs nothing from the network.
 *
 * The classroom plays a video in a sandboxed frame whose origin is opaque.
 * Some browsers refuse that frame's loads of the app's own files (seen with
 * the app on localhost: the request never leaves the browser), and then the
 * page has no GSAP and no KaTeX: every step shows at once and nothing moves.
 * The app itself may load them, so here it does, once, and writes them into
 * the page: scripts and the KaTeX stylesheet inline, its fonts as data URLs.
 * Anything that cannot be fetched keeps its original tag.
 */

const memo = new Map<string, Promise<string | null>>();

function once(key: string, load: () => Promise<string | null>): Promise<string | null> {
  let hit = memo.get(key);
  if (!hit) {
    hit = load().catch(() => null);
    memo.set(key, hit);
    // A failed fetch is not remembered: the next page tries again.
    void hit.then((value) => {
      if (value === null) memo.delete(key);
    });
  }
  return hit;
}

function text(url: string): Promise<string | null> {
  return once(`text:${url}`, async () => {
    const res = await fetch(url);
    return res.ok ? res.text() : null;
  });
}

function dataUrl(url: string, type: string): Promise<string | null> {
  return once(`data:${url}`, async () => {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return `data:${type};base64,${btoa(binary)}`;
  });
}

/** Only the app's own files: an absolute path on this origin. */
const ownFile = (url: string) => url.startsWith('/') && !url.startsWith('//');

/** The stylesheet with each font as a data URL (woff2 only: every browser that plays these reads it). */
async function inlineCss(href: string): Promise<string | null> {
  const css = await text(href);
  if (css === null) return null;
  const base = href.slice(0, href.lastIndexOf('/') + 1);
  const fonts = [...css.matchAll(/url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/g)].map((m) => m[1]);
  const urls = new Map<string, string>();
  await Promise.all(
    [...new Set(fonts)].map(async (font) => {
      const absolute = font.startsWith('/') ? font : base + font;
      const data = ownFile(absolute) ? await dataUrl(absolute, 'font/woff2') : null;
      if (data) urls.set(font, data);
    }),
  );
  // Each @font-face keeps just its woff2 source, now carried in the page.
  return css.replace(
    /src\s*:\s*url\(\s*["']?([^"')]+\.woff2)["']?\s*\)\s*format\(["']woff2["']\)[^;}]*/g,
    (whole, font: string) => {
      const data = urls.get(font);
      return data ? `src:url(${data}) format("woff2")` : whole;
    },
  );
}

/** Whether the html is a Visualise video page (its HyperFrames root). */
export function isVisualisePage(html: string | undefined): html is string {
  return !!html && html.includes('data-composition-id="main"');
}

/** The page with its own scripts and stylesheets written into it. */
export async function selfContainedVisualisePage(html: string): Promise<string> {
  const tags = [
    ...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/g),
    ...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*\/?>/g),
  ].filter((m) => ownFile(m[1]));
  const swaps = await Promise.all(
    tags.map(async (m) => {
      const isScript = m[0].startsWith('<script');
      const body = isScript ? await text(m[1]) : await inlineCss(m[1]);
      if (body === null) return null;
      return {
        tag: m[0],
        with: isScript
          ? `<script>${body.replace(/<\/script/gi, '<\\/script')}</script>`
          : `<style>${body.replace(/<\/style/gi, '<\\/style')}</style>`,
      };
    }),
  );
  let page = html;
  for (const swap of swaps) if (swap) page = page.split(swap.tag).join(swap.with);
  return page;
}
