import { safeKatexOptions } from '@openmaic/dsl';
import katex from 'katex';

/** Studyzi palette, shared by the KaTeX colour macros and the composition CSS. */
export const VISUAL_PALETTE = {
  navy: '#022B42',
  chalk: '#F2F8FA',
  teal: '#12B8A1',
  coral: '#EE4623',
  yellow: '#F5D65B',
  muted: '#9FB6C2',
} as const;

/**
 * Colour macros the storyboard may use inside LaTeX, so a model can colour
 * one part of an equation the way a teacher would with chalk:
 * `\teal{A}`, `\coral{(x-2)}`, `\yellow{B = 3}`.
 */
// In a macro body `#1` is the argument, so the colour's own `#` is written `##`.
const hex = (color: string) => color.replace('#', '##');
export const VISUAL_KATEX_MACROS: Record<string, string> = {
  '\\teal': `\\textcolor{${hex(VISUAL_PALETTE.teal)}}{#1}`,
  '\\coral': `\\textcolor{${hex(VISUAL_PALETTE.coral)}}{#1}`,
  '\\yellow': `\\textcolor{${hex(VISUAL_PALETTE.yellow)}}{#1}`,
  '\\chalk': `\\textcolor{${hex(VISUAL_PALETTE.chalk)}}{#1}`,
};

/**
 * Models often put a phrase where LaTeX is expected ("line of symmetry"),
 * which maths mode would set as one run of italic letters with no spaces. A
 * string with no commands and two or more real words is set as text instead.
 */
export function normaliseVisualLatex(source: string): string {
  if (!source.includes('\\') && /[a-zA-Z]{3,}\s+[a-zA-Z]{2,}/.test(source)) {
    return `\\text{${source.replace(/[{}]/g, '')}}`;
  }
  return source;
}

/**
 * Render storyboard LaTeX to HTML. Throws a KaTeX ParseError on bad input,
 * which the validator turns into a message the model can act on. `trust` stays
 * off, so `\href`, `\includegraphics` and friends cannot reach the page.
 */
export function renderVisualLatex(source: string, displayMode = true): string {
  return katex.renderToString(
    normaliseVisualLatex(source),
    safeKatexOptions({
      displayMode,
      throwOnError: true,
      output: 'html' as const,
      strict: 'ignore' as const,
      maxSize: 20,
      maxExpand: 200,
      macros: { ...VISUAL_KATEX_MACROS },
    }),
  );
}
