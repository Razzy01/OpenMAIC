import type { Storyboard } from './storyboard';

/**
 * A worked storyboard, used as the model's example of a good plan and as a
 * test fixture. It mirrors the hand-made partial fractions explainer.
 */
export const PARTIAL_FRACTIONS_EXAMPLE: Storyboard = {
  title: 'Partial fractions',
  subtitle: 'A-level Pure Mathematics',
  steps: [
    {
      heading: 'You can already add fractions',
      narration:
        'To add a half and a third, rewrite both over the same bottom, then add the tops.',
      visual: {
        kind: 'transform',
        from: '\\frac{1}{2} + \\frac{1}{3}',
        to: '\\frac{3}{6} + \\frac{2}{6} = \\yellow{\\frac{5}{6}}',
        note: 'same bottom, then add the tops',
      },
    },
    {
      heading: 'Algebra works the same way',
      narration:
        'Two algebraic fractions combine into one over the product of their denominators.',
      visual: {
        kind: 'equation',
        lines: [
          '\\frac{\\teal{2}}{\\teal{x+1}} + \\frac{\\coral{3}}{\\coral{x-2}}',
          '= \\frac{\\teal{2}(x-2) + \\coral{3}(x+1)}{(x+1)(x-2)}',
          '= \\frac{5x-1}{(x+1)(x-2)}',
        ],
        emphasis: 2,
      },
    },
    {
      heading: 'Partial fractions runs it backwards',
      narration:
        'Now start from the single fraction and ask: which simple fractions add up to it? One piece per bracket.',
      visual: {
        kind: 'equation',
        lines: ['\\frac{5x-1}{(x+1)(x-2)} = \\frac{\\teal{A}}{x+1} + \\frac{\\coral{B}}{x-2}'],
      },
    },
    {
      heading: 'Each cliff belongs to one piece',
      narration:
        'The curve shoots off at x equals minus one and at x equals two. Near each cliff it looks like just one of the pieces.',
      visual: {
        kind: 'graph',
        xRange: [-4, 5],
        yRange: [-8, 8],
        curves: [
          { expr: '(5*x-1)/((x+1)*(x-2))', color: 'chalk' },
          { expr: '3/(x-2)', color: 'coral', label: '\\frac{3}{x-2}' },
          { expr: '2/(x+1)', color: 'teal', label: '\\frac{2}{x+1}' },
        ],
        verticals: [
          { x: -1, color: 'teal', label: 'x=-1' },
          { x: 2, color: 'coral', label: 'x=2' },
        ],
      },
    },
    {
      heading: 'Cover-up: pick an x that deletes a term',
      narration:
        'Multiply out to get one identity. Putting x equals two deletes the A term; putting x equals minus one deletes the B term.',
      visual: {
        kind: 'steps',
        lead: '5x-1 = \\teal{A}(x-2) + \\coral{B}(x+1)',
        columns: [
          {
            tag: 'put x = 2',
            color: 'coral',
            lines: ['9 = 3\\coral{B}'],
            answer: '\\coral{B} = 3',
          },
          {
            tag: 'put x = −1',
            color: 'teal',
            lines: ['-6 = -3\\teal{A}'],
            answer: '\\teal{A} = 2',
          },
        ],
      },
    },
    {
      heading: 'Split it, and it integrates',
      narration:
        'So the fraction splits into two simple pieces, and each piece integrates to a logarithm.',
      visual: {
        kind: 'result',
        latex: '\\frac{5x-1}{(x+1)(x-2)} = \\frac{\\teal{2}}{x+1} + \\frac{\\coral{3}}{x-2}',
        caption: 'One simple fraction per bracket',
      },
    },
  ],
};
