/**
 * Problems in a drawn scene that we can see without a browser. Each one is
 * written so the model can act on it.
 */
import { Script } from 'node:vm';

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
