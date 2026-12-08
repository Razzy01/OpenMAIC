/**
 * Problems in a drawn scene that we can see without a browser. Each one is
 * written so the model can act on it.
 */
import { Script } from 'node:vm';

import { compileExpression, graphFormulas } from './graph';
import { SCENE_PARAMS, type SceneParts } from './page';
import type { TimedScene, VideoScript } from './script';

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
    problems.push(`graph() draws into an empty box from the html, but there is no element with id ${missing.join(', ')}`);
  }
  for (const formula of graphFormulas(parts.js)) {
    try {
      compileExpression(formula);
    } catch (error) {
      problems.push(`${error instanceof Error ? error.message : String(error)}; write it in x with + - * / ^, brackets and sin cos tan sqrt abs ln log exp`);
    }
  }
  const partIds = [...parts.js.matchAll(/\bid\s*:\s*(['"`])([^'"`]+)\1/g)].map((m) => m[2]);
  const foreign = partIds.filter((id) => !id.startsWith(prefix));
  if (foreign.length) problems.push(`graph part ids must start with ${prefix}: ${foreign.slice(0, 6).join(', ')}`);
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
    [...parts.html.matchAll(/\bclass=(["'])([^"']+)\1/g)].flatMap((m) => m[2].split(/\s+/).filter(Boolean)),
  );
  const missing = new Set<string>();
  for (const m of parts.js.matchAll(/\b(?:appear|draw|travel|dim|focus|hide|camera)\s*\(\s*(['"`])([^'"`]+)\1/g)) {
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

export function staticProblems(script: VideoScript, scene: TimedScene, parts: SceneParts): string[] {
  const problems: string[] = [];
  const syntax = syntaxProblem(parts.js);
  if (syntax) problems.push(syntax);
  if (/<\/script/i.test(parts.js) || /<script/i.test(parts.html)) {
    problems.push('no <script> tags: html is markup only, and all animation goes in the js block');
  }
  if (/<(img|iframe|link|object|embed)\b/i.test(parts.html) || /@import|url\(\s*['"]?https?:/i.test(parts.css)) {
    problems.push('no external images, frames, stylesheets or fonts; draw with SVG and HTML');
  }

  const prefix = `s${scene.n}-`;
  const ids = [...parts.html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const foreign = ids.filter((id) => !id.startsWith(prefix));
  if (foreign.length) problems.push(`ids must start with ${prefix}: ${foreign.slice(0, 6).join(', ')}`);

  if (script.kind === 'maths' && !/data-tex=/.test(parts.html)) {
    problems.push('this is a maths scene: write every equation as an element with data-tex="LaTeX" and no text inside');
  }
  const plainFraction = parts.html.match(/>[^<]*\b\d*[a-z]?\s*\)?\s*\/\s*\(?[a-z0-9]/i);
  if (script.kind === 'maths' && plainFraction) {
    problems.push(`a fraction is written as plain text ("${plainFraction[0].slice(1, 40)}"); use data-tex`);
  }

  if (FORBIDDEN.test(parts.js)) {
    problems.push(
      'the animation uses something forbidden (repeat:-1, Math.random, Date, timers, requestAnimationFrame, fetch or import)',
    );
  }
  // Elements made by script escape HyperFrames' layout audit (overlaps go
  // unreported) and break its contract that every timed element is in the HTML.
  if (/createElement(NS)?\s*\(|\.innerHTML\b|\.outerHTML\b|insertAdjacent(HTML|Element|Text)|\.(append|appendChild|prepend|insertBefore|replaceChildren)\s*\(|\.textContent\s*=|\.innerText\s*=/.test(parts.js)) {
    problems.push(
      'the js makes or changes elements (createElement, innerHTML, textContent, appendChild...); write every element, with its text, in the html block; the js only animates',
    );
  }
  // Our moves animate opacity: an element hidden another way never shows up.
  const hiddenStyle = /display\s*:\s*none|visibility\s*:\s*hidden/i;
  if (hiddenStyle.test(parts.html) || hiddenStyle.test(parts.css) || /<[^>]*\shidden(\s|=|>|\/)/.test(parts.html)) {
    problems.push(
      'never hide elements with display:none, visibility:hidden or the hidden attribute; they would never show. Every element is already invisible until its appear() or draw(), so just leave it visible in the html',
    );
  }
  problems.push(...graphProblems(parts, prefix, ids));
  problems.push(...missingTargets(parts, ids));
  if (/\b(gsap|tl)\s*\./.test(parts.js)) {
    problems.push('use only the ready-made moves (appear, draw, travel, dim, focus, hide, camera); no gsap or tl calls');
  }
  const firsts = [...parts.js.matchAll(/\b(?:appear|draw)\(\s*(['"`])([^'"`]+)\1/g)].map((m) => m[2]);
  const twice = [...new Set(firsts.filter((sel, i) => firsts.indexOf(sel) !== i))];
  if (twice.length) {
    problems.push(
      `appear()/draw() is called more than once for: ${twice.join(', ')}; an element appears only once (use focus/dim after that)`,
    );
  }
  return problems;
}
