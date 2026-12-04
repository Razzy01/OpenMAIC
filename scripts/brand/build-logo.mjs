#!/usr/bin/env node
/**
 * Builds the Studyzi logo files from code, so they can be regenerated and
 * tweaked without a design tool.
 *
 * The mark: three rising peaks (coral, yellow, teal) on the brand navy, the
 * learner's climb. The wordmark: "studyzi" drawn as rounded monoline strokes
 * (no font needed), "zi" in coral, and the dot of the i is a small teal peak
 * that echoes the mark.
 *
 *   node scripts/brand/build-logo.mjs
 *
 * Writes the SVGs into public/, then renders the PNG/ICO files with sharp.
 * If sharp is not resolvable from this folder, point SHARP_PATH at a
 * node_modules/sharp folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const NAVY = '#022b42';
const TEAL = '#12b8a1';
const CORAL = '#ee4623';
const YELLOW = '#f5d65b';

const PUBLIC = 'public';
const APP = 'app';

// ── Mark ──────────────────────────────────────────────────────────────────
// Drawn on a 128 grid. Peaks are filled and stroked in their own color with
// round joins, which softens the corners without changing their silhouette.
const PEAKS = [
  { fill: TEAL, points: '60,96 85,30 110,96' },
  { fill: YELLOW, points: '34,96 57,50 80,96' },
  { fill: CORAL, points: '18,96 35,64 52,96' },
];

function peaks() {
  return PEAKS.map(
    ({ fill, points }) =>
      `<polygon points="${points}" fill="${fill}" stroke="${fill}" stroke-width="7" stroke-linejoin="round"/>`,
  ).join('');
}

/** Square mark: rounded navy tile with the peaks. */
function markSvg({ tile = true, rim = false } = {}) {
  const bg = tile
    ? `<rect width="128" height="128" rx="30" fill="${NAVY}"/>` +
      (rim
        ? `<rect x="0.75" y="0.75" width="126.5" height="126.5" rx="29.25" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1.5"/>`
        : '')
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${bg}${peaks()}</svg>\n`;
}

// ── Wordmark ──────────────────────────────────────────────────────────────
// Centerline geometry. Stroke 13: x-height edges at y 40..90, ascenders at
// 14, the y's descender at 114.
const STROKE = 13;
const STUDY = [
  // s
  'M34.5 50.5C31.5 46.5 27 46.5 21.5 46.5C13 46.5 7.5 50 7.5 55.75C7.5 61.5 13 64.2 21 65C29 65.8 35 68.5 35 74.25C35 80 29.5 83.5 21 83.5C14.5 83.5 9.5 82 6.5 79',
  // t
  'M64.5 20.5V72A11.5 11.5 0 0 0 76 83.5M55 46.5H75',
  // u
  'M95.5 46.5V65A18.5 18.5 0 0 0 132.5 65M132.5 46.5V83.5',
  // d
  'M189.5 20.5V83.5M171 46.5A18.5 18.5 0 1 0 171 83.5A18.5 18.5 0 1 0 171 46.5',
  // y
  'M209.5 46.5V65A18.5 18.5 0 0 0 246.5 65M246.5 46.5V92A15.5 15.5 0 0 1 231 107.5H217',
].join('');
const ZI = [
  // z
  'M266.5 46.5H294.5L266.5 83.5H294.5',
  // i
  'M314.5 46.5V83.5',
].join('');
// The i's dot: a little teal peak.
const DOT = '304.5,30 314.5,12 324.5,30';
const WORD_WIDTH = 332;

function wordmark({ ink, accent, dot }) {
  const s = `fill="none" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"`;
  return (
    `<path d="${STUDY}" stroke="${ink}" ${s}/>` +
    `<path d="${ZI}" stroke="${accent}" ${s}/>` +
    `<polygon points="${DOT}" fill="${dot}" stroke="${dot}" stroke-width="5" stroke-linejoin="round"/>`
  );
}

const LIGHT = { ink: NAVY, accent: CORAL, dot: TEAL };
const DARK = { ink: '#f2f8fa', accent: '#f2613f', dot: '#2fd0b8' };

/** Horizontal lockup: tile mark + wordmark. */
function lockupSvg(colors, { rim = false } = {}) {
  // The tile is 88 high, from just above the ascenders to the baseline.
  const tile = 88;
  const scale = tile / 128;
  const gap = 18;
  const wx = tile + gap;
  const width = wx + WORD_WIDTH;
  const height = 120;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">` +
    `<g transform="translate(0 4) scale(${scale})">${markSvg({ rim }).replace(/<\/?svg[^>]*>\n?/g, '')}</g>` +
    `<g transform="translate(${wx} 0)">${wordmark(colors)}</g>` +
    `</svg>\n`
  );
}

/** Wordmark alone (no tile). */
function wordSvg(colors) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WORD_WIDTH} 120">` +
    wordmark(colors) +
    `</svg>\n`
  );
}

// ── Write SVGs ────────────────────────────────────────────────────────────
const files = {
  'studyzi-mark.svg': markSvg(),
  'studyzi-mark-peaks.svg': markSvg({ tile: false }),
  'studyzi-logo.svg': lockupSvg(LIGHT),
  'studyzi-logo-dark.svg': lockupSvg(DARK, { rim: true }),
  'studyzi-wordmark.svg': wordSvg(LIGHT),
  'studyzi-wordmark-dark.svg': wordSvg(DARK),
};
for (const [name, svg] of Object.entries(files)) {
  fs.writeFileSync(path.join(PUBLIC, name), svg);
}
fs.writeFileSync(path.join(APP, 'icon.svg'), markSvg());
console.log(`Wrote ${Object.keys(files).length} SVGs to public/ and app/icon.svg`);

// ── Render PNG / ICO ──────────────────────────────────────────────────────
const require = createRequire(import.meta.url);
let sharp;
try {
  sharp = require(process.env.SHARP_PATH || 'sharp');
} catch {
  console.log('sharp not found: skipped PNG/ICO. Set SHARP_PATH to render them.');
  process.exit(0);
}

const png = (svg, width, height) =>
  sharp(Buffer.from(svg), { density: 600 })
    .resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

// Same paths and sizes as the upstream assets they replace, so every
// hard-coded reference picks up the new brand.
fs.writeFileSync(path.join(PUBLIC, 'openmaic-mark.png'), await png(markSvg(), 128, 128));
fs.writeFileSync(path.join(PUBLIC, 'logo-horizontal.png'), await png(lockupSvg(LIGHT), 1232, 269));
fs.writeFileSync(
  path.join(PUBLIC, 'openmaic-share-logo.png'),
  await png(lockupSvg(LIGHT), 1080, 236),
);
fs.writeFileSync(path.join(APP, 'apple-icon.png'), await png(markSvg(), 180, 180));
fs.writeFileSync(path.join(PUBLIC, 'studyzi-mark-512.png'), await png(markSvg(), 512, 512));

// favicon.ico with PNG-encoded 16/32/48 entries.
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((s) => png(markSvg(), s, s)));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s, e);
  header.writeUInt8(s, e + 1);
  header.writeUInt8(0, e + 2);
  header.writeUInt8(0, e + 3);
  header.writeUInt16LE(1, e + 4);
  header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(images[i].length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += images[i].length;
});
fs.writeFileSync(path.join(APP, 'favicon.ico'), Buffer.concat([header, ...images]));
console.log('Rendered PNGs, apple-icon.png and favicon.ico');
