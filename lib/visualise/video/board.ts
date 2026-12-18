/**
 * The board: how a worked-maths Visualise video is drawn. The model does not
 * write html or animation code for maths. It fills in a small JSON board (the
 * line the scene works from, the rows of working, an optional graph, and per
 * step a caption and the moves that go with it), and this code lays it out on
 * fixed places and times every move. Nothing can float into another line, and
 * each move lands while its caption says it.
 *
 *   { "pin": "x^2-5x+6=0",
 *     "rows": [ { "id": "r1", "tex": "[[p:\\teal{(x-2)}]][[q:\\yellow{(x-3)}]] = 0" },
 *               { "id": "r2", "from": "r1", "tex": "[[p:\\teal{x-2}]] = 0 \\text{ or } [[q:\\yellow{x-3}]] = 0" } ],
 *     "steps": [ { "caption": "Factorise: two numbers ...", "do": ["write r1"] },
 *                { "caption": "A product is **zero** when ...", "do": ["write r2", "pulse r2.p"] } ] }
 */
import katex from 'katex';
import { z } from 'zod';

import { extractJson } from '../validate';
import { compileExpression } from './graph';
import type { SceneParts } from './page';
import type { TimedScene } from './script';
import { prepTex, texMacros, texTags } from './work';

export const BOARD_ROWS = 5;
const CAPTION_WORDS = 30;

const name = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9]*$/, 'an id is letters and digits, starting with a letter');
const pair = z.tuple([z.number(), z.number()]);
const color = z.enum(['teal', 'coral', 'ink', 'yellow']).optional();
const place = z
  .enum([
    'above',
    'below',
    'left',
    'right',
    'above-right',
    'above-left',
    'below-right',
    'below-left',
  ])
  .optional();

const graphSchema = z.object({
  x: pair,
  y: pair,
  xLabel: z.string().max(20).optional(),
  yLabel: z.string().max(20).optional(),
  step: pair.optional(),
  curves: z
    .array(
      z.object({
        id: name,
        f: z.string().max(200).optional(),
        points: z.array(pair).max(80).optional(),
        smooth: z.boolean().optional(),
        from: z.number().optional(),
        to: z.number().optional(),
        color,
      }),
    )
    .max(4)
    .default([]),
  dots: z
    .array(z.object({ id: name, at: pair, color }))
    .max(8)
    .default([]),
  guides: z
    .array(
      z.object({
        id: name,
        x: z.number().optional(),
        y: z.number().optional(),
        to: z.number().optional(),
        dashed: z.boolean().optional(),
        color,
      }),
    )
    .max(8)
    .default([]),
  notes: z
    .array(
      z.object({
        id: name,
        at: pair,
        tex: z.string().max(120).optional(),
        text: z.string().max(60).optional(),
        place,
        color,
      }),
    )
    .max(10)
    .default([]),
});

export const boardSchema = z.object({
  pin: z.string().trim().min(1).max(400).optional(),
  rows: z
    .array(z.object({ id: name, tex: z.string().trim().min(1).max(400), from: name.optional() }))
    .max(BOARD_ROWS)
    .default([]),
  graph: graphSchema.optional(),
  steps: z
    .array(
      z.object({
        caption: z.string().trim().min(1).max(320).optional(),
        do: z.array(z.string().trim()).max(8).default([]),
      }),
    )
    .min(1)
    .max(8),
});

export type Board = z.infer<typeof boardSchema>;
type Graph = z.infer<typeof graphSchema>;

const VERBS = ['write', 'reveal', 'strike', 'pulse', 'mark', 'dim', 'focus', 'show'] as const;
type Verb = (typeof VERBS)[number];
export interface BoardAction {
  verb: Verb;
  target: string;
  piece?: string;
}

/** "strike r1.b" -> { verb: 'strike', target: 'r1', piece: 'b' }, or undefined. */
export function parseAction(text: string): BoardAction | undefined {
  const m = text.trim().match(/^([a-z]+)\s+([A-Za-z][A-Za-z0-9]*)(?:\.([A-Za-z]\w*))?$/);
  if (!m || !(VERBS as readonly string[]).includes(m[1])) return undefined;
  return { verb: m[1] as Verb, target: m[2], piece: m[3] };
}

/**
 * A single LaTeX backslash in a JSON string is read as an escape: "\frac"
 * arrives as a form feed and "rac", "\times" as a tab and "imes". Put the
 * backslash back; a line of maths never holds a control character.
 */
const restoreBackslashes = (text: string, keepNewlines = false) =>
  text
    .replace(/\f/g, '\\f')
    .replace(/\t/g, '\\t')
    .replace(/\x08/g, '\\b')
    .replace(/\r/g, '\\r')
    .replace(/\v/g, '\\v')
    .replace(keepNewlines ? /\n(?=[a-z])/g : /\n/g, '\\n');

function restoreAll(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const b = raw as Record<string, unknown>;
  const fix = (v: unknown, keep = false) =>
    typeof v === 'string' ? restoreBackslashes(v, keep) : v;
  if ('pin' in b) b.pin = fix(b.pin);
  if (Array.isArray(b.rows))
    for (const r of b.rows)
      if (r && typeof r === 'object')
        (r as Record<string, unknown>).tex = fix((r as Record<string, unknown>).tex);
  const notes = (b.graph as Record<string, unknown> | undefined)?.notes;
  if (Array.isArray(notes))
    for (const n of notes)
      if (n && typeof n === 'object' && 'tex' in n)
        (n as Record<string, unknown>).tex = fix((n as Record<string, unknown>).tex);
  if (Array.isArray(b.steps)) {
    for (const s of b.steps)
      if (s && typeof s === 'object' && 'caption' in s)
        (s as Record<string, unknown>).caption = fix((s as Record<string, unknown>).caption, true);
  }
  return raw;
}

export type BoardParse = { ok: true; board: Board } | { ok: false; problems: string[] };

/** Reads a board reply: one JSON object. */
export function parseBoard(reply: string): BoardParse {
  let raw: unknown;
  try {
    raw = extractJson(reply);
  } catch (error) {
    return {
      ok: false,
      problems: [
        `the reply was not one JSON object (${error instanceof Error ? error.message : String(error)})`,
      ],
    };
  }
  const parsed = boardSchema.safeParse(restoreAll(raw));
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues
        .slice(0, 12)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    };
  }
  return { ok: true, board: parsed.data };
}

const TEX_COLORS = { tealText: '#12B8A1', yellow: '#F5D65B', coral: '#EE4623' };
function texProblem(tex: string): string {
  const opens = (tex.match(/\[\[[A-Za-z]\w*:/g) ?? []).length;
  const closes = (tex.match(/\]\]/g) ?? []).length;
  if (opens !== closes) return 'every [[name: ...]] tag needs its closing ]] (and tags never nest)';
  try {
    katex.renderToString(prepTex(tex), {
      throwOnError: true,
      output: 'html',
      macros: texMacros(TEX_COLORS),
      trust: (ctx) => ctx.command === '\\htmlClass',
      strict: (code: string) => (code === 'htmlExtension' ? 'ignore' : 'warn'),
    });
    return '';
  } catch (error) {
    return `the LaTeX does not read: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`;
  }
}

/** The maths inside a caption's $...$ pairs. */
const captionMaths = (caption: string) => [...caption.matchAll(/\$([^$]+)\$/g)].map((m) => m[1]);

function graphParts(graph: Graph | undefined) {
  const parts = new Map<string, 'axes' | 'curve' | 'dot' | 'guide' | 'note'>();
  if (!graph) return parts;
  parts.set('axes', 'axes');
  graph.curves.forEach((c) => parts.set(c.id, 'curve'));
  graph.dots.forEach((d) => parts.set(d.id, 'dot'));
  graph.guides.forEach((g) => parts.set(g.id, 'guide'));
  graph.notes.forEach((n) => parts.set(n.id, 'note'));
  return parts;
}

/**
 * The line a row's tagged pieces fly down from: the row (or the pin) its
 * "from" names, when they share at least one tag. Otherwise the row is just
 * written, so a loose "from" never fails a board.
 */
function carriedFrom(
  board: Board,
  row: Board['rows'][number],
): { id: string; tex: string } | undefined {
  if (!row.from) return undefined;
  const at = board.rows.indexOf(row);
  const source =
    row.from === 'pin'
      ? board.pin !== undefined
        ? { id: 'pin', tex: board.pin }
        : undefined
      : board.rows.slice(0, Math.max(0, at)).find((r) => r.id === row.from);
  if (!source) return undefined;
  const shared = texTags(row.tex).some((tag) => texTags(source.tex).includes(tag));
  return shared ? { id: source.id, tex: source.tex } : undefined;
}

/** Everything wrong with a board, each written so the model can act on it. */
export function boardProblems(board: Board, scene: TimedScene): string[] {
  const problems: string[] = [];
  if (board.steps.length !== scene.steps.length) {
    problems.push(
      `"steps" has ${board.steps.length} entries; this scene has ${scene.steps.length} steps, one entry each, in order`,
    );
  }
  if (board.graph && board.rows.length) {
    problems.push(
      'a scene has rows of working or a graph, not both: put the curve\'s equation in "pin" and leave "rows" empty',
    );
  }
  if (!board.graph && !board.rows.length)
    problems.push('the board is empty: give it rows of working (or a graph)');

  // Ids: unique, and never our own names.
  const parts = graphParts(board.graph);
  const ids = [...board.rows.map((r) => r.id), ...[...parts.keys()].filter((id) => id !== 'axes')];
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (twice.length)
    problems.push(`ids must be different: ${twice.join(', ')} is used more than once`);
  const reserved = ids.filter((id) => /^(pin|axes|rows|graph|cap\d+)$/.test(id));
  if (reserved.length) problems.push(`these ids are ours, choose others: ${reserved.join(', ')}`);

  // The maths reads; "from" names the pin or a row above.
  if (board.pin) {
    const p = texProblem(board.pin);
    if (p) problems.push(`pin: ${p}`);
  }
  const rows = new Map(board.rows.map((r) => [r.id, r]));
  board.rows.forEach((row, i) => {
    const p = texProblem(row.tex);
    if (p) problems.push(`row ${row.id}: ${p}`);
    if (!row.from || row.from === 'pin') return;
    if (!board.rows.slice(0, i).some((r) => r.id === row.from)) {
      problems.push(
        `row ${row.id} has "from": "${row.from}", which must be "pin" or a row above it`,
      );
    }
  });
  board.graph?.notes.forEach((n) => {
    if (!n.tex && !n.text) problems.push(`note ${n.id} needs tex or text`);
    if (n.tex) {
      const p = texProblem(n.tex);
      if (p) problems.push(`note ${n.id}: ${p}`);
    }
  });
  if (board.graph) {
    const g = board.graph;
    if (!(g.x[0] < g.x[1]) || !(g.y[0] < g.y[1]))
      problems.push('graph x and y are [smallest, largest]');
    for (const c of g.curves) {
      if (!c.f && !(c.points && c.points.length > 1))
        problems.push(`curve ${c.id} needs f (a formula in x) or points`);
      if (c.f) {
        try {
          compileExpression(c.f);
        } catch (error) {
          problems.push(
            `curve ${c.id}: ${error instanceof Error ? error.message : String(error)}; write it in x with + - * / ^, brackets and sin cos tan sqrt abs ln log exp`,
          );
        }
      }
    }
    for (const guide of g.guides)
      if (guide.x === undefined && guide.y === undefined)
        problems.push(`guide ${guide.id} needs x or y`);
  }

  // Captions: short, and maths only inside $...$.
  board.steps.forEach((step, i) => {
    const caption = step.caption ?? '';
    const words = caption
      .replace(/\$[^$]*\$/g, ' m ')
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    if (words > CAPTION_WORDS)
      problems.push(`step ${i + 1} caption has ${words} words; at most ${CAPTION_WORDS}`);
    if ((caption.match(/\$/g) ?? []).length % 2)
      problems.push(`step ${i + 1} caption has an unclosed $`);
    if (/\\[A-Za-z]/.test(caption.replace(/\$[^$]*\$/g, ''))) {
      problems.push(`step ${i + 1} caption has LaTeX outside $...$: put maths between $ signs`);
    }
    for (const tex of captionMaths(caption)) {
      const p = texProblem(tex);
      if (p) problems.push(`step ${i + 1} caption $${tex.slice(0, 30)}$: ${p}`);
    }
  });

  // Moves: known, aimed at something that is on the board when they happen.
  const written = new Set<string>();
  const shown = new Set<string>();
  const revealed = new Set<string>();
  board.steps.forEach((step, i) => {
    for (const text of step.do) {
      const action = parseAction(text);
      const at = `step ${i + 1} "${text}"`;
      if (!action) {
        problems.push(
          `${at}: a move is "verb target", verb one of ${VERBS.join(', ')}; target a row id, row.piece, pin, pin.piece or a graph part id`,
        );
        continue;
      }
      const { verb, target, piece } = action;
      const row = rows.get(target);
      const isPin = target === 'pin';
      const part = parts.get(target);
      if (!row && !isPin && !part) {
        problems.push(`${at}: there is no row, pin or graph part called ${target}`);
        continue;
      }
      if (isPin && !board.pin) {
        problems.push(`${at}: this board has no pin`);
        continue;
      }
      if (piece) {
        const tex = row?.tex ?? (isPin ? board.pin : undefined);
        if (!tex) problems.push(`${at}: only rows and the pin have pieces`);
        else if (!texTags(tex).includes(piece))
          problems.push(`${at}: ${target} has no piece tagged [[${piece}:...]]`);
      }
      if (verb === 'write') {
        if (!row || piece) problems.push(`${at}: write takes a row id (the whole row)`);
        else if (written.has(target)) problems.push(`${at}: ${target} is written twice`);
        else {
          const source = carriedFrom(board, row);
          if (source && source.id !== 'pin' && !written.has(source.id)) {
            problems.push(`${at}: ${target} comes from ${source.id}, so write ${source.id} first`);
          }
          written.add(target);
        }
        continue;
      }
      if (verb === 'show') {
        if (!part)
          problems.push(`${at}: show is for graph parts (axes, curves, dots, guides, notes)`);
        else if (shown.has(target)) problems.push(`${at}: ${target} is shown twice`);
        else shown.add(target);
        continue;
      }
      if (verb === 'reveal') {
        if (!row || !piece) problems.push(`${at}: reveal takes row.piece`);
        else if (!written.has(target))
          problems.push(`${at}: write ${target} before revealing a piece of it`);
        else revealed.add(`${target}.${piece}`);
        continue;
      }
      // strike, pulse, mark, dim, focus: on something already on the board.
      if (row && !written.has(target)) problems.push(`${at}: ${target} is not written yet`);
      if (part && !shown.has(target)) problems.push(`${at}: ${target} is not shown yet`);
      if (verb === 'strike' && part) problems.push(`${at}: strike is for rows and their pieces`);
    }
  });
  const unwritten = board.rows.filter((r) => !written.has(r.id)).map((r) => r.id);
  if (unwritten.length)
    problems.push(
      `rows never written: ${unwritten.join(', ')}; every row is written by one step ("write ${unwritten[0]}")`,
    );
  const unshown = [...parts.keys()].filter((id) => !shown.has(id));
  if (unshown.length)
    problems.push(
      `graph parts never shown: ${unshown.join(', ')}; build the graph one part at a time with "show ..."`,
    );
  // A revealed piece waits hidden while its row is written: it can't also fly down.
  for (const key of revealed) {
    const [rowId, piece] = key.split('.');
    const row = rows.get(rowId);
    const source = row ? carriedFrom(board, row) : undefined;
    if (source && texTags(source.tex).includes(piece)) {
      problems.push(
        `${key} carries down from ${source.id}, so it arrives with the row; reveal only a new piece`,
      );
    }
  }
  return problems;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Caption text: **word** is highlighted, $...$ is typeset maths. */
function captionHtml(caption: string): string {
  return caption
    .split(/(\$[^$]+\$)/g)
    .map((part) =>
      part.startsWith('$') && part.endsWith('$') && part.length > 2
        ? `<span class="ctex" data-tex="${escapeHtml(part.slice(1, -1))}"></span>`
        : escapeHtml(part).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>'),
    )
    .join('');
}

/** How long each move takes, so the next one waits for it. */
const LENGTH: Record<string, number> = {
  write: 1.4,
  transform: 2.2,
  reveal: 0.7,
  strike: 0.8,
  pulse: 0.8,
  mark: 0.9,
  dim: 0.5,
  focus: 0.5,
  axes: 0.9,
  curve: 2.8,
  dot: 0.6,
  guide: 1.1,
  note: 0.6,
};
const r1 = (n: number) => Math.round(n * 10) / 10;

/** The board as the scene's html and js, drawn with the page's ready-made moves. */
export function compileBoard(
  board: Board,
  scene: TimedScene,
  fallbackCaptions: string[] = [],
): SceneParts {
  const p = `s${scene.n}-`;
  const rows = new Map(board.rows.map((r) => [r.id, r]));
  const parts = graphParts(board.graph);
  const html: string[] = [];
  if (board.pin) {
    html.push(
      `<div class="bd-pin${board.graph ? ' bd-pin-left' : ''}" id="${p}pin" data-tex="${escapeHtml(board.pin)}"></div>`,
    );
  }
  if (board.rows.length) {
    html.push(`<div class="bd-rows${board.pin ? '' : ' bd-rows-full'}" id="${p}rows">`);
    for (const row of board.rows) {
      const source = carriedFrom(board, row);
      const from = source ? ` data-from="${p}${source.id}"` : '';
      html.push(
        `  <div class="bd-row" id="${p}${row.id}"${from} data-tex="${escapeHtml(row.tex)}"></div>`,
      );
    }
    html.push('</div>');
  }
  if (board.graph) html.push(`<div class="bd-graph" id="${p}graph"></div>`);
  board.steps.forEach((step, i) => {
    const caption = step.caption ?? fallbackCaptions[i] ?? '';
    if (caption) html.push(`<p class="cap" id="${p}cap${i + 1}">${captionHtml(caption)}</p>`);
  });

  const js: string[] = [];
  if (board.graph) {
    const g = board.graph;
    const prefixed = {
      ...g,
      curves: g.curves.map((c) => ({ ...c, id: p + c.id })),
      dots: g.dots.map((d) => ({ ...d, id: p + d.id })),
      guides: g.guides.map((x) => ({ ...x, id: p + x.id })),
      notes: g.notes.map((n) => ({ ...n, id: p + n.id })),
    };
    js.push(`graph('#${p}graph', ${JSON.stringify(prefixed)});`);
  }
  // Pieces that are revealed later are hidden from the start.
  const later = board.steps
    .flatMap((s) => s.do.map(parseAction))
    .filter((a): a is BoardAction => a?.verb === 'reveal');
  for (const a of later) js.push(`holdBack('#${p}${a.target} .wk-${a.piece}');`);

  const sel = (a: BoardAction) => `#${p}${a.target}${a.piece ? ` .wk-${a.piece}` : ''}`;
  const carries = (id: string) => {
    const row = rows.get(id);
    return Boolean(row && carriedFrom(board, row));
  };
  board.steps.forEach((step, i) => {
    const timed = scene.steps[i];
    if (!timed) return;
    const start = timed.start;
    const end = timed.end;
    if (html.some((h) => h.includes(`id="${p}cap${i + 1}"`))) {
      js.push(`appear('#${p}cap${i + 1}', ${r1(start)}, 'rise');`);
      if (i + 1 < scene.steps.length) js.push(`hide('#${p}cap${i + 1}', ${r1(end - 0.4)});`);
    }
    const actions = step.do.map(parseAction).filter((a): a is BoardAction => Boolean(a));
    const lengths = actions.map((a) => {
      if (a.verb === 'write') return carries(a.target) ? LENGTH.transform : LENGTH.write;
      if (a.verb === 'show') return LENGTH[parts.get(a.target) ?? 'note'];
      return LENGTH[a.verb];
    });
    // Moves follow one another from just after the caption; squeezed if the step is short.
    const room = Math.max(0.5, end - start - 0.9);
    const need = lengths.reduce((sum, l) => sum + l + 0.3, 0);
    const squeeze = need > room ? room / need : 1;
    let t = start + 0.5;
    actions.forEach((a, k) => {
      const at = r1(t);
      const s = `'${sel(a)}'`;
      switch (a.verb) {
        case 'write':
          js.push(carries(a.target) ? `transform(${s}, ${at});` : `write(${s}, ${at});`);
          break;
        case 'reveal':
          js.push(`reveal(${s}, ${at});`);
          break;
        case 'show': {
          const kind = parts.get(a.target);
          const id = a.target === 'axes' ? `'#${p}graph-axes'` : s;
          if (kind === 'axes') js.push(`appear(${id}, ${at}, 'fade');`);
          else if (kind === 'curve') js.push(`trace(${id}, ${at}, 2.6);`);
          else if (kind === 'guide') js.push(`draw(${id}, ${at}, 1);`);
          else if (kind === 'dot') js.push(`appear(${id}, ${at}, 'pop');`);
          else js.push(`appear(${id}, ${at}, 'rise');`);
          break;
        }
        default: {
          const target = a.target === 'axes' ? `'#${p}graph-axes'` : s;
          js.push(`${a.verb}(${target}, ${at});`);
        }
      }
      t += (lengths[k] + 0.3) * squeeze;
    });
  });
  return { css: '', html: html.join('\n'), js: js.join('\n') };
}
