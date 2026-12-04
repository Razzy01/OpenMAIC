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
  [
    [124, 58, 237],
    [14, 162, 142],
  ],
  [
    [147, 51, 234],
    [14, 162, 142],
  ],
  [
    [108, 92, 231],
    [14, 162, 142],
  ],
  [
    [139, 92, 246],
    [18, 184, 161],
  ],
  [
    [168, 85, 247],
    [18, 184, 161],
  ],
  [
    [109, 40, 217],
    [10, 108, 96],
  ],
  [
    [167, 139, 250],
    [47, 208, 184],
  ],
  [
    [176, 160, 255],
    [85, 210, 188],
  ],
  [
    [196, 181, 253],
    [127, 224, 208],
  ],
  [
    [214, 196, 255],
    [157, 231, 216],
  ],
  [
    [99, 102, 241],
    [20, 111, 144],
  ],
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

/**
 * Fallback for violet shades not in the maps above (tints, dark surfaces):
 * any color whose hue is violet keeps its perceived lightness and chroma
 * (OKLCH) but takes the brand teal's hue, so dark text stays dark and pale
 * tints stay pale.
 */
const TEAL_HUE = 178; // OKLCH hue of #12b8a1
const NAVY_HUE = 236; // OKLCH hue of #022b42

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklch(r, g, b) {
  const [lr, lg, lb] = [r, g, b].map((v) => toLin(v / 255));
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  let h = (Math.atan2(bb, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return [L, Math.hypot(a, bb), h];
}

function oklchToRgb(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(toGam);
}

/** Returns the teal equivalent, or null when the color is not violet. */
function shiftViolet(r, g, b) {
  const [L, C, h] = rgbToOklch(r, g, b);
  if (h < 270 || h > 330 || C < 0.015) return null;
  // Accents and tints go teal; near-neutral greys and dark surfaces go to
  // the navy family, so dark mode stays blue-black rather than green.
  const hue = C >= 0.03 && L >= 0.35 ? TEAL_HUE : NAVY_HUE;
  // Reduce chroma until the teal version fits in sRGB.
  for (let c = C; c >= 0; c -= 0.002) {
    const rgb = oklchToRgb(L, c, hue);
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) {
      return rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
    }
  }
  return null;
}

const hex2 = (n) => n.toString(16).padStart(2, '0');

function recolor(css) {
  let next = css.replace(hexRe, (m) => HEX[m.toLowerCase()]);
  next = next.replace(/#([0-9a-f]{6})(?![0-9a-f])/gi, (m, h) => {
    const t = shiftViolet(
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    );
    return t ? `#${t.map(hex2).join('')}` : m;
  });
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
  // Any other violet rgb()/rgba(), comma or space syntax.
  next = next.replace(
    /(rgba?\(\s*)(\d{1,3})(\s*,\s*|\s+)(\d{1,3})(\s*,\s*|\s+)(\d{1,3})(?=\s*[,/)])/g,
    (m, head, r, s1, g, s2, b) => {
      const t = shiftViolet(+r, +g, +b);
      return t ? `${head}${t[0]}${s1}${t[1]}${s2}${t[2]}` : m;
    },
  );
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
