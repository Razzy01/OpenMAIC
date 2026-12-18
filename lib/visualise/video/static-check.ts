/**
 * Problems in a drawn scene that we can see without a browser. Each one is
 * written so the model can act on it.
 */
import { Script } from 'node:vm';

import katex from 'katex';

import { compileExpression, graphFormulas } from './graph';
import { SCENE_PARAMS, type SceneParts } from './page';
import type { TimedScene, VideoScript } from './script';
import { prepTex, texTags } from './work';

/** A syntax error in a scene's js, with the line it is on, or ''. */
export function syntaxProblem(js: string): string {
  try {
    // Same wrapper as the page: a function plus a block (two lines before the code).
    new Script(`(function (${SCENE_PARAMS.join(', ')}) {\n{\n${js}\n}\n})`);
    return '';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? (error.stack ?? '') : '';
    const line = Number(stack.match(/:(\d+)\n/)?.[1]) - 2;
    const text = line > 0 ? (js.split('\n')[line - 1] ?? '') : '';
    return `your js has a syntax error: ${message}${text ? ` (line ${line}: ${text.trim().slice(0, 120)})` : ''}`;
  }
}

/** graph() calls: the box exists, the formulas read, and the parts' ids are this scene's. */
function graphProblems(parts: SceneParts, prefix: string, htmlIds: string[]): string[] {
  if (!/\bgraph\s*\(/.test(parts.js)) return [];
  const problems: string[] = [];
  const hosts = [...parts.js.matchAll(/\bgraph\s*\(\s*(['"`])#([\w-]+)\1/g)].map((m) => m[2]);
  const missing = hosts.filter((id) => !htmlIds.includes(id));
  if (missing.length) {
    problems.push(
      `graph() draws into an empty box from the html, but there is no element with id ${missing.join(', ')}`,
    );
  }
  for (const formula of graphFormulas(parts.js)) {
    try {
      compileExpression(formula);
    } catch (error) {
      problems.push(
        `${error instanceof Error ? error.message : String(error)}; write it in x with + - * / ^, brackets and sin cos tan sqrt abs ln log exp`,
      );
    }
  }
  // In a js string a single backslash is eaten: '\frac12' arrives as a form feed and "rac12".
  const eaten = [...parts.js.matchAll(/\btex\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)]
    .map((m) => m[2])
    .filter((tex) => /(^|[^\\])\\[a-zA-Z,;!]/.test(tex.replace(/\\\\/g, '')));
  if (eaten.length) {
    problems.push(
      `graph note tex is inside a js string, so every LaTeX backslash must be written twice: ${eaten[0].slice(0, 40)} must be ${eaten[0].slice(0, 40).replace(/\\/g, '\\\\')}`,
    );
  }
  const partIds = [...parts.js.matchAll(/\bid\s*:\s*(['"`])([^'"`]+)\1/g)].map((m) => m[2]);
  const foreign = partIds.filter((id) => !id.startsWith(prefix));
  if (foreign.length)
    problems.push(`graph part ids must start with ${prefix}: ${foreign.slice(0, 6).join(', ')}`);
  return problems;
}

const decode = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

interface TexElement {
  id: string;
  tex: string;
  from?: string;
}

/** Every element with data-tex, in page order, with its id and data-from. */
function texElements(html: string): TexElement[] {
  return [...html.matchAll(/<[a-z][^>]*?\sdata-tex=(["'])([\s\S]*?)\1[^>]*>/gi)].map((m) => ({
    id: m[0].match(/\sid=(["'])([^"']+)\1/)?.[2] ?? '',
    tex: decode(m[2]),
    from: m[0].match(/\sdata-from=(["'])([^"']+)\1/)?.[2],
  }));
}

/**
 * The maths reads (KaTeX accepts it), every tag is closed, and each line of
 * working names an earlier line it comes from and carries at least one piece
 * of it, so transform() has something to move.
 */
function mathsProblems(parts: SceneParts): string[] {
  const problems: string[] = [];
  const lines = texElements(parts.html);
  const seen = new Map<string, TexElement>();
  for (const line of lines) {
    const label = line.id ? `#${line.id}` : `data-tex="${line.tex.slice(0, 40)}"`;
    const opens = (line.tex.match(/\[\[[A-Za-z]\w*:/g) ?? []).length;
    const closes = (line.tex.match(/\]\]/g) ?? []).length;
    if (opens !== closes)
      problems.push(`${label}: every [[name: ...]] tag needs its closing ]] (and tags never nest)`);
    try {
      katex.renderToString(prepTex(line.tex), {
        throwOnError: true,
        output: 'html',
        trust: (ctx) => ctx.command === '\\htmlClass',
        strict: (code: string) => (code === 'htmlExtension' ? 'ignore' : 'warn'),
      });
    } catch (error) {
      problems.push(
        `${label}: the LaTeX does not read: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`,
      );
    }
    if (line.from) {
      const source = seen.get(line.from);
      if (!source) {
        problems.push(
          `${label} has data-from="${line.from}", which must be the id of a line above it in the html`,
        );
      } else {
        const carried = texTags(line.tex).filter((tag) => texTags(source.tex).includes(tag));
        if (!carried.length) {
          problems.push(
            `${label} comes from #${line.from} but no tagged piece carries over: tag what moves with the same [[name:...]] in both lines`,
          );
        }
      }
    }
    if (line.id) seen.set(line.id, line);
  }
  // transform() needs data-from; write() on a line that has one loses the motion.
  const byId = new Map(lines.map((line) => [line.id, line]));
  for (const m of parts.js.matchAll(/\b(write|transform)\s*\(\s*(['"`])#([\w-]+)\2/g)) {
    const line = byId.get(m[3]);
    if (!line) continue;
    if (m[1] === 'transform' && !line.from) {
      problems.push(
        `transform('#${m[3]}') needs data-from on that line (the line it comes from); use write() for a first line`,
      );
    }
    if (m[1] === 'write' && line.from) {
      problems.push(
        `#${m[3]} comes from #${line.from}: use transform('#${m[3]}', t) so its pieces move down`,
      );
    }
  }
  return problems;
}

/**
 * Every id and class a move animates exists in the scene: the html, or a part
 * graph() makes. A move aimed at nothing silently does nothing, so the part
 * the narration talks about never shows.
 */
function missingTargets(parts: SceneParts, htmlIds: string[]): string[] {
  const ids = new Set(htmlIds);
  for (const m of parts.html.matchAll(/\bid='([^']+)'/g)) ids.add(m[1]);
  for (const m of parts.js.matchAll(/\bid\s*:\s*(['"`])([^'"`]+)\1/g)) ids.add(m[2]);
  for (const m of parts.js.matchAll(/\bgraph\s*\(\s*(['"`])#([\w-]+)\1/g)) ids.add(`${m[2]}-axes`);
  const classes = new Set(
    [...parts.html.matchAll(/\bclass=(["'])([^"']+)\1/g)].flatMap((m) =>
      m[2].split(/\s+/).filter(Boolean),
    ),
  );
  for (const line of texElements(parts.html))
    for (const tag of texTags(line.tex)) classes.add(`wk-${tag}`);
  for (const m of parts.js.matchAll(/\bid\s*:\s*(['"`])([^'"`]+)\1/g)) ids.add(`${m[2]}-pen`);
  const missing = new Set<string>();
  for (const m of parts.js.matchAll(
    /\b(?:appear|draw|travel|dim|focus|hide|camera|write|transform|strike|mark|trace|pulse|turn|flow)\s*\(\s*(['"`])([^'"`]+)\1/g,
  )) {
    const selector = m[2];
    if (selector.includes('${')) continue;
    for (const [token] of selector.matchAll(/[#.][\w-]+/g)) {
      const name = token.slice(1);
      // The skeleton's own scene and title elements are not the model's to check.
      if (/^(scene|title)-\d+$/.test(name)) continue;
      if (token[0] === '#' ? !ids.has(name) : !classes.has(name)) missing.add(token);
    }
  }
  return missing.size
    ? [
        `these are animated but nothing in the scene has them: ${[...missing].slice(0, 8).join(', ')}. Add each element to the html (or as a graph part), or fix the name in the js`,
      ]
    : [];
}

const FORBIDDEN =
  /repeat\s*:\s*-1|Math\.random|Date\.now|new\s+Date|setTimeout|setInterval|requestAnimationFrame|\bfetch\s*\(|XMLHttpRequest|import\s*\(/;

export function staticProblems(
  script: VideoScript,
  scene: TimedScene,
  parts: SceneParts,
): string[] {
  const problems: string[] = [];
  const syntax = syntaxProblem(parts.js);
  if (syntax) problems.push(syntax);
  if (/<\/script/i.test(parts.js) || /<script/i.test(parts.html)) {
    problems.push('no <script> tags: html is markup only, and all animation goes in the js block');
  }
  if (
    /<(img|iframe|link|object|embed)\b/i.test(parts.html) ||
    /@import|url\(\s*['"]?https?:/i.test(parts.css)
  ) {
    problems.push('no external images, frames, stylesheets or fonts; draw with SVG and HTML');
  }

  const prefix = `s${scene.n}-`;
  const ids = [...parts.html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const foreign = ids.filter((id) => !id.startsWith(prefix));
  if (foreign.length)
    problems.push(`ids must start with ${prefix}: ${foreign.slice(0, 6).join(', ')}`);

  // Working written as loose equations loses the motion between lines.
  const texCount = (parts.html.match(/\sdata-tex=/g) ?? []).length;
  if (
    script.kind === 'maths' &&
    texCount >= 2 &&
    !/class=(["'])[^"']*\bwork\b/.test(parts.html) &&
    !/\bgraph\s*\(/.test(parts.js)
  ) {
    problems.push(
      'this scene works maths line by line: put the lines in a <div class="work"> box (one <div class="line"> each, data-from and [[tags]]) and reveal them with write()/transform()',
    );
  }
  if (script.kind === 'maths' && !/data-tex=/.test(parts.html)) {
    problems.push(
      'this is a maths scene: write every equation as an element with data-tex="LaTeX" and no text inside',
    );
  }
  const plainFraction = parts.html.match(/>[^<]*\b\d*[a-z]?\s*\)?\s*\/\s*\(?[a-z0-9]/i);
  if (script.kind === 'maths' && plainFraction) {
    problems.push(
      `a fraction is written as plain text ("${plainFraction[0].slice(1, 40)}"); use data-tex`,
    );
  }

  if (FORBIDDEN.test(parts.js)) {
    problems.push(
      'the animation uses something forbidden (repeat:-1, Math.random, Date, timers, requestAnimationFrame, fetch or import)',
    );
  }
  // Elements made by script escape HyperFrames' layout audit (overlaps go
  // unreported) and break its contract that every timed element is in the HTML.
  if (
    /createElement(NS)?\s*\(|\.innerHTML\b|\.outerHTML\b|insertAdjacent(HTML|Element|Text)|\.(append|appendChild|prepend|insertBefore|replaceChildren)\s*\(|\.textContent\s*=|\.innerText\s*=/.test(
      parts.js,
    )
  ) {
    problems.push(
      'the js makes or changes elements (createElement, innerHTML, textContent, appendChild...); write every element, with its text, in the html block; the js only animates',
    );
  }
  // Our moves animate opacity: an element hidden another way never shows up.
  const hiddenStyle = /display\s*:\s*none|visibility\s*:\s*hidden/i;
  if (
    hiddenStyle.test(parts.html) ||
    hiddenStyle.test(parts.css) ||
    /<[^>]*\shidden(\s|=|>|\/)/.test(parts.html)
  ) {
    problems.push(
      'never hide elements with display:none, visibility:hidden or the hidden attribute; they would never show. Every element is already invisible until its appear() or draw(), so just leave it visible in the html',
    );
  }
  problems.push(...graphProblems(parts, prefix, ids));
  problems.push(...missingTargets(parts, ids));
  problems.push(...mathsProblems(parts));
  if (/\b(gsap|tl)\s*\./.test(parts.js)) {
    problems.push(
      'use only the ready-made moves (appear, draw, travel, turn, flow, dim, focus, hide, camera, write, transform, strike, mark, trace); no gsap or tl calls',
    );
  }
  const firsts = [
    ...parts.js.matchAll(/\b(?:appear|draw|write|transform|trace)\(\s*(['"`])([^'"`]+)\1/g),
  ].map((m) => m[2]);
  const twice = [...new Set(firsts.filter((sel, i) => firsts.indexOf(sel) !== i))];
  if (twice.length) {
    problems.push(
      `appear()/draw()/write()/transform()/trace() is called more than once for: ${twice.join(', ')}; an element appears only once (use focus/dim after that)`,
    );
  }
  return problems;
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Gives every id the scene prefix it is missing (s2-), with every reference to it,
 * so a scene is never redrawn just for a name. An id that is the bare prefix
 * ("s2") becomes "s2-scene".
 */
export function prefixIds(parts: SceneParts, n: number): SceneParts {
  const prefix = `s${n}-`;
  const ids = [...new Set([...parts.html.matchAll(/\bid="([^"\s]+)"/g)].map((m) => m[1]))].filter(
    // A name that reads as a colour (#fff) is left for the check to report.
    (id) => !id.startsWith(prefix) && !/^[0-9a-f]{3,8}$/i.test(id),
  );
  let { css, html, js } = parts;
  for (const id of ids) {
    const renamed = id === `s${n}` ? `${prefix}scene` : `${prefix}${id}`;
    const e = escapeRe(id);
    html = html
      .replace(new RegExp(`\\b(id|for|data-from)="${e}"`, 'g'), `$1="${renamed}"`)
      .replace(new RegExp(`(href="|url\\(\\s*)#${e}(?![\\w-])`, 'g'), `$1#${renamed}`);
    const selector = new RegExp(`#${e}(?![\\w-])`, 'g');
    css = css.replace(selector, `#${renamed}`);
    js = js
      .replace(selector, `#${renamed}`)
      .replace(
        new RegExp(`getElementById\\(\\s*(['"\`])${e}\\1\\s*\\)`, 'g'),
        `getElementById($1${renamed}$1)`,
      );
  }
  return { css, html, js };
}
