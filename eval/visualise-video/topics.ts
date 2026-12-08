import type { VideoRequest } from '@/lib/visualise/video/prompts';

/** Stage-1 topics: two from the spike plus three new kinds (a mechanism, a graph method, a molecular model). */
export const TOPICS: { slug: string; request: VideoRequest }[] = [
  {
    slug: 'photosynthesis',
    request: {
      topic: 'The light-dependent reaction of photosynthesis',
      level: 'A-level biology',
      context:
        'On the thylakoid membrane: light hits photosystem II, an excited electron passes along the electron transport chain to photosystem I, water is split (photolysis) to replace it, protons build up in the thylakoid space and flow through ATP synthase to make ATP, and NADP is reduced at the end. Start from where it happens in the chloroplast.',
      language: 'English',
    },
  },
  {
    slug: 'partial-fractions',
    request: {
      topic: 'Partial fractions with two linear factors',
      level: 'A-level maths',
      context:
        'Split (5x + 1) / ((x - 1)(x + 2)) into partial fractions. Show the identity A/(x - 1) + B/(x + 2), multiply out, use x = 1 to find A = 2 and x = -2 to find B = 3, end on the answer 2/(x - 1) + 3/(x + 2), then build the graph of y = (5x + 1)/((x - 1)(x + 2)) step by step: the asymptotes x = 1 and x = -2, where it crosses the axes (x = -1/5 and y = -1/2), then trace the curve.',
      language: 'English',
    },
  },
  {
    slug: 'electric-motor',
    request: {
      topic: 'How a simple DC electric motor turns',
      level: 'O-level physics',
      context:
        'A coil carrying current sits between the poles of a magnet. The force on each side of the coil (Fleming’s left-hand rule) is in opposite directions, so the coil turns. The split-ring commutator reverses the current every half turn so it keeps turning the same way.',
      language: 'English',
    },
  },
  {
    slug: 'completing-the-square',
    request: {
      topic: 'Completing the square to find the turning point',
      level: 'O-level maths',
      context:
        'Write x² + 6x + 5 as (x + 3)² − 4 by halving the 6 and subtracting 9; the turning point of y = x² + 6x + 5 is therefore (−3, −4), the lowest point of the parabola.',
      language: 'English',
    },
  },
  {
    slug: 'enzyme-action',
    request: {
      topic: 'How an enzyme speeds up a reaction (induced fit)',
      level: 'O-level biology',
      context:
        'The substrate fits into the active site, the active site changes shape slightly to grip it (induced fit), the enzyme–substrate complex lowers the activation energy, the products leave and the enzyme is unchanged and reused. High temperature denatures the active site.',
      language: 'English',
    },
  },
];
