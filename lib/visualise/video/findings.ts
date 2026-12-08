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
  /** The whole finding as JSON: element ids can sit in any of its fields. */
  raw: string;
}

/** Findings we never send back: about our skeleton, not the model's drawing. */
const IGNORED = new Set(['composition_file_too_large']);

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
      list.push({
        severity: severity === 'warning' || severity === 'info' ? severity : 'error',
        code: String(v.code ?? v.rule ?? ''),
        message,
        selector: typeof v.selector === 'string' ? v.selector : undefined,
        time: Number.isFinite(time) ? time : undefined,
        fixHint: typeof hint === 'string' ? hint : undefined,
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
  const lines = mine.map((f) => {
    const ids = [...new Set((f.raw.match(/#s\d+-[\w-]+/g) ?? []).map((s) => s.slice(1)))];
    const named = ids.map((id) => {
      const text = elementText(parts.html, id);
      return text ? `${id} ("${text}")` : id;
    });
    return [
      `- [${f.severity}] ${f.code}: ${f.message}`,
      named.length ? ` Elements: ${named.join(' and ')}.` : '',
      f.time !== undefined ? ` At ${f.time}s.` : '',
      f.fixHint ? ` Fix: ${f.fixHint}` : '',
    ].join('');
  });
  return [...new Set(lines)];
}

export const FIX_HINTS = `How to fix:
- content_overlap: move one of the two labels to free space (keep it next to its part, with a leader line), or dim/remove the label from an earlier step before the new one arrives. Never shrink text below 28px.
- canvas_overflow / container_overflow: pull the element inside x 100..1820, y 200..1000.
- contrast: use ink ${PALETTE.ink}, teal text ${PALETTE.tealText} or focus ${PALETTE.coral} for text; never teal ${PALETTE.teal} or yellow for text.
- invalid_inline_script_syntax: your js does not parse; fix the line named.
- line_unread / dead_stretch: give text more time on screen, or add one small move in the long still stretch.`;
