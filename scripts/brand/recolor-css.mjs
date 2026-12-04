#!/usr/bin/env node
/**
 * Re-applies the brand palette to the app's component stylesheets.
 *
 * Upstream OpenMAIC writes its violet accent as literal colors in a number of
 * component CSS files (tour, composer, attachments, classroom, course end).
 * This script swaps each of those literals for its brand equivalent:
 * violet -> teal, indigo-500 -> ocean. It is idempotent, so after merging an
 * upstream release, take upstream's version of any conflicting CSS file and
 * run it again:
 *
 *   node scripts/brand/recolor-css.mjs          # rewrite files
 *   node scripts/brand/recolor-css.mjs --check  # list files still violet
 *
 * Tailwind classes (bg-violet-500, ...) are NOT touched: app/brand-theme.css
 * re-points those palettes instead.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['app', 'components'];
const SKIP = new Set(['app/brand-theme.css']);

/** Violet hex -> brand teal hex (lower-case keys). */
const HEX = {
  '#f5f3ff': '#ebfaf7',
  '#ede9fe': '#d6f5ee',
  '#ddd6fe': '#b4ecdf',
  '#ddd6ff': '#b4ecdf',
  '#cfc5ff': '#9de7d8',
  '#c4b5fd': '#7fe0d0',
  '#c3a5ff': '#7fe0d0',
  '#a78bfa': '#2fd0b8',
  '#a855f7': '#0ea28e',
  '#8b5cf6': '#0ea28e',
  '#8b47ea': '#0ea28e',
  '#8143ef': '#0c9480',
  '#7c3aed': '#0b8676',
  '#9333ea': '#0b8676',
  '#722ed1': '#0b8676',
  '#7e22ce': '#0a6c60',
  '#6d28d9': '#0a6c60',
  '#5b21b6': '#0b574f',
};

/** Violet rgb channels -> brand rgb channels (alpha is kept). */
const RGB = [
  [[124, 58, 237], [14, 162, 142]],
  [[147, 51, 234], [14, 162, 142]],
  [[108, 92, 231], [14, 162, 142]],
  [[139, 92, 246], [18, 184, 161]],
  [[168, 85, 247], [18, 184, 161]],
  [[109, 40, 217], [10, 108, 96]],
  [[167, 139, 250], [47, 208, 184]],
  [[176, 160, 255], [85, 210, 188]],
  [[196, 181, 253], [127, 224, 208]],
  [[214, 196, 255], [157, 231, 216]],
  [[99, 102, 241], [20, 111, 144]],
];

const check = process.argv.includes('--check');

function listCss(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listCss(full));
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

const hexRe = new RegExp(`(${Object.keys(HEX).join('|')})(?![0-9a-f])`, 'gi');

function recolor(css) {
  let next = css.replace(hexRe, (m) => HEX[m.toLowerCase()]);
  for (const [[r, g, b], [nr, ng, nb]] of RGB) {
    // rgba(124, 58, 237, 0.3) / rgb(124,58,237)
    next = next.replace(
      new RegExp(`(rgba?\\(\\s*)${r}\\s*,\\s*${g}\\s*,\\s*${b}(\\s*[,)])`, 'g'),
      `$1${nr}, ${ng}, ${nb}$2`,
    );
    // rgb(124 58 237 / 0.3)
    next = next.replace(
      new RegExp(`(rgba?\\(\\s*)${r}\\s+${g}\\s+${b}(\\s*[/)])`, 'g'),
      `$1${nr} ${ng} ${nb}$2`,
    );
  }
  return next;
}

const changed = [];
for (const root of ROOTS) {
  for (const file of listCss(root)) {
    const rel = file.split(path.sep).join('/');
    if (SKIP.has(rel)) continue;
    const css = fs.readFileSync(file, 'utf8');
    const next = recolor(css);
    if (next !== css) {
      changed.push(rel);
      if (!check) fs.writeFileSync(file, next);
    }
  }
}

if (check) {
  console.log(changed.length ? `Still violet:\n  ${changed.join('\n  ')}` : 'All brand.');
  process.exitCode = changed.length ? 1 : 0;
} else {
  console.log(changed.length ? `Recolored:\n  ${changed.join('\n  ')}` : 'Nothing to recolor.');
}
