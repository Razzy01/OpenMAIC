/**
 * HyperFrames `check` findings, sorted to the scene they belong to and written
 * so the model can act on them: which element (with its text), when, and how to
 * fix that kind of problem.
 */
import { PALETTE, type SceneParts } from './page';
import type { TimedScene } from './script';

export interface Finding {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  selector?: string;
  time?: number;
  fixHint?: string;
  /** The text the finding is about, when it names one (e.g. one KaTeX character). */
  text?: string;
  /** Where on the 1920x1080 canvas. */
  box?: { x: number; y: number; width: number; height: number };
  /** The whole finding as JSON: element ids can sit in any of its fields. */
  raw: string;
}

/** Findings we never send back: about our skeleton, not the model's drawing. */
const IGNORED = new Set(['composition_file_too_large']);
/**
 * Findings HyperFrames reports more softly than a lesson can afford. Text cut
 * off at the canvas edge is only "info" there (off-canvas motion can be on
 * purpose in a film); in an explainer it is always a broken frame.
 */
const RAISED: Record<string, Finding['severity']> = { canvas_overflow: 'error' };

function readBox(value: unknown): Finding['box'] {
  if (!value || typeof value !== 'object') return undefined;
  const b = value as Record<string, unknown>;
  const x = Number(b.x ?? b.left);
  const y = Number(b.y ?? b.top);
  const width = Number(b.width);
  const height = Number(b.height);
  return [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : undefined;
}

/** Reads `hyperframes check --json` output, whatever its nesting. */
export function parseFindings(raw: string): Finding[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [{ severity: 'error', code: 'unparsed', message: raw.slice(0, 1500), raw: '' }];
  }
  const list: Finding[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const v = value as Record<string, unknown>;
    const message = v.message ?? v.msg;
    if (typeof message === 'string' && (v.code || v.rule || v.severity || v.level)) {
      const severity = String(v.severity ?? v.level ?? 'error').toLowerCase();
      const time = Number(v.time ?? v.at);
      const hint = v.fixHint ?? v.fix;
      // Our audit speaks through console warnings: a label on a line, or a flow
      // running through empty space, is an error.
      const audit = message.match(/^(label_overlap|flow_off_path) at ([\d.]+)s: ([\s\S]*)$/);
      const code = audit ? audit[1] : String(v.code ?? v.rule ?? '');
      // An animation aimed at an element that isn't there: the part never shows.
      const missingTarget = /target .* not found/i.test(message);
      list.push({
        severity: audit
          ? 'error'
          : (RAISED[code] ??
            (missingTarget || !(severity === 'warning' || severity === 'info')
              ? 'error'
              : severity)),
        code,
        message: audit ? audit[3] : message,
        // The audit's message names the moment; the warning itself is logged at load.
        selector: audit ? undefined : typeof v.selector === 'string' ? v.selector : undefined,
        time: audit ? Number(audit[2]) : Number.isFinite(time) ? time : undefined,
        fixHint: typeof hint === 'string' ? hint : undefined,
        text: typeof v.text === 'string' ? v.text : undefined,
        box: readBox(v.bbox ?? v.rect),
        raw: JSON.stringify(v),
      });
      return;
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  return list.filter((f) => !IGNORED.has(f.code));
}

function elementText(html: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = html.match(new RegExp(`id="${escaped}"[^>]*>([^<]{0,60})`));
  const tex = html.match(new RegExp(`id="${escaped}"[^>]*data-tex="([^"]{0,60})`));
  return (text?.[1] || tex?.[1] || '').trim();
}

/** The findings that belong to one scene: by its id prefix, else by time. */
export function sceneFindings(findings: Finding[], scene: TimedScene, parts: SceneParts): string[] {
  const prefix = `#s${scene.n}-`;
  const mine = findings.filter((f) => {
    if (f.severity === 'info') return false;
    const text = f.raw;
    if (text.includes(prefix)) return true;
    const t = f.time;
    return !/#s\d+-/.test(text) && t !== undefined && t >= scene.start && t < scene.end;
  });
  // Findings about pieces inside one of our elements (each character of a typeset
  // equation, say) carry no id of ours: group them by problem and moment, and
  // say what text it is and where, so the model can tell which block to move.
  const groups = new Map<string, Finding[]>();
  for (const f of mine) {
    const key = /#s\d+-/.test(f.raw) ? f.raw : `${f.code}@${f.time ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const lines = [...groups.values()].map((group) => {
    const f = group[0];
    const ids = [
      ...new Set(group.flatMap((g) => g.raw.match(/#s\d+-[\w-]+/g) ?? []).map((s) => s.slice(1))),
    ];
    const named = ids.map((id) => {
      const text = elementText(parts.html, id);
      return text ? `${id} ("${text}")` : id;
    });
    const texts = [...new Set(group.map((g) => g.text).filter(Boolean))].slice(0, 12);
    const boxes = group
      .map((g) => g.box)
      .filter((b): b is NonNullable<Finding['box']> => Boolean(b));
    const area = boxes.length
      ? ` Around x ${Math.round(Math.min(...boxes.map((b) => b.x)))}..${Math.round(Math.max(...boxes.map((b) => b.x + b.width)))}, y ${Math.round(Math.min(...boxes.map((b) => b.y)))}..${Math.round(Math.max(...boxes.map((b) => b.y + b.height)))}.`
      : '';
    return [
      `- [${f.severity}] ${f.code}: ${f.message}`,
      named.length ? ` Elements: ${named.join(' and ')}.` : '',
      !named.length && texts.length ? ` Text: ${texts.map((t) => `"${t}"`).join(' ')}.` : '',
      area,
      f.time !== undefined ? ` At ${f.time}s.` : '',
      f.fixHint ? ` Fix: ${f.fixHint}` : '',
    ].join('');
  });
  return [...new Set(lines)];
}

export const FIX_HINTS = `How to fix:
- label_overlap: a label lies across a line or another label at that moment. Move the label into clear space beside its part, never over a stroke; if space is tight, put it outside the drawing with a short leader line to the part, or dim/hide a label from an earlier step first.
- flow_off_path: the moving dots of a flow() run through empty space. Give flow() the exact corner points of the wire, vessel or stem they travel along (the same coordinates as the drawn line), in order.
- content_overlap: two blocks share the same spot at that moment (often an equation placed where an earlier one still shows). Move one to free space, or hide() the earlier one before the new one appears. For labels: move one of the two labels to free space (keep it next to its part, with a leader line), or dim/remove the label from an earlier step before the new one arrives. Never shrink text below 28px.
- canvas_overflow / container_overflow: text runs off the canvas and is cut. Pull the element inside x 100..1820, y 200..1000, give a long equation data-maxw, or split it over two lines.
- console_warning "GSAP target ... not found": a move names an element that doesn't exist (a typo, or a part never added to the html). Add the element or fix the name.
- frame_mostly_empty: at that moment the scene shows far less than it did a step earlier, so something meant to be on screen is invisible. Look for a hide() with no later appear(), a group hidden while its children appear, or a part placed off the canvas.
- contrast: use ink ${PALETTE.ink}, teal text ${PALETTE.tealText} or focus ${PALETTE.coral} for text; never teal ${PALETTE.teal} or yellow for text.
- invalid_inline_script_syntax: your js does not parse; fix the line named.
- line_unread / dead_stretch: give text more time on screen, or add one small move in the long still stretch.`;
