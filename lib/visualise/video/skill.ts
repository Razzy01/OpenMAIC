/**
 * The Studyzi `visualise` skill (skills/visualise/SKILL.md): the rules for
 * planning, scripting, drawing and offering a Visualise video, kept as words
 * so they can be improved without code changes. The generator reads the
 * Script and Drawing sections.
 */
import 'server-only';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface VisualiseSkill {
  planning: string;
  script: string;
  drawing: string;
  /** How worked maths looks on the board (optional: older copies of the skill have none). */
  board: string;
  chat: string;
}

/** Splits the skill into its `## ` sections (frontmatter and title dropped). */
export function parseVisualiseSkill(markdown: string): VisualiseSkill {
  const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const sections = new Map<string, string>();
  for (const part of body.split(/^## /m).slice(1)) {
    const newline = part.indexOf('\n');
    sections.set(part.slice(0, newline).trim().toLowerCase(), part.slice(newline + 1).trim());
  }
  const get = (name: string) => {
    const text = sections.get(name);
    if (!text) throw new Error(`The visualise skill has no "## ${name}" section`);
    return text;
  };
  return {
    planning: get('planning'),
    script: get('script'),
    drawing: get('drawing'),
    board: sections.get('board') ?? '',
    chat: get('chat'),
  };
}

let cached: VisualiseSkill | undefined;
export function loadVisualiseSkill(): VisualiseSkill {
  return (cached ??= parseVisualiseSkill(
    readFileSync(path.join(process.cwd(), 'skills/visualise/SKILL.md'), 'utf8'),
  ));
}
