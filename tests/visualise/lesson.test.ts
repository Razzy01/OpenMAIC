import { describe, expect, it } from 'vitest';

import { lessonSeconds, stepLabel } from '@/lib/visualise/lesson';
import { explainStep, generateLesson, validateLesson } from '@/lib/visualise/lesson-generate';
import { LESSON_EXAMPLE } from '@/lib/visualise/lesson-prompt';

describe('visualise lessons', () => {
  it('accepts the prompt example', () => {
    const checked = validateLesson(LESSON_EXAMPLE);
    expect(checked.ok).toBe(true);
    expect(lessonSeconds(LESSON_EXAMPLE)).toBeGreaterThan(60);
  });

  it('rejects LaTeX in what the voice reads and bad board LaTeX', () => {
    const bad = structuredClone(LESSON_EXAMPLE);
    bad.steps[1].say = 'Now we have x^2 + 6x on the left.';
    bad.steps[2].write = [{ latex: '\\frac{1}{' }];
    const checked = validateLesson(bad);
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.problems.some((p) => p.startsWith('steps[1].say'))).toBe(true);
      expect(checked.problems.some((p) => p.startsWith('steps[2].write[0]'))).toBe(true);
    }
  });

  it('sends problems back to the model and accepts the fix', async () => {
    const bad = structuredClone(LESSON_EXAMPLE);
    bad.steps[0].say = 'We solve \\(x^2\\) today.';
    const replies = [JSON.stringify(bad), `Here it is:\n${JSON.stringify(LESSON_EXAMPLE)}`];
    const prompts: string[] = [];
    const result = await generateLesson({ topic: 'completing the square' }, async (_s, prompt) => {
      prompts.push(prompt);
      return replies.shift()!;
    });
    expect(result.attempts).toBe(2);
    expect(prompts[1]).toContain('steps[0].say');
    expect(result.lesson.steps).toHaveLength(LESSON_EXAMPLE.steps.length);
  });

  it('labels a step by its heading or its first words', () => {
    expect(stepLabel({ heading: 'Find A', say: 'x', write: [] })).toBe('Find A');
    expect(stepLabel({ say: 'one two three four five six seven eight nine ten', write: [] })).toBe(
      'one two three four five six seven eight…',
    );
  });

  it('explains a step again', async () => {
    const explanation = await explainStep(
      {
        lessonTitle: 'Completing the square',
        said: 'Add nine to both sides.',
        board: [],
        written: [],
      },
      async () => '{"say":"Nine is three times three.","write":[{"latex":"3 \\\\times 3 = 9"}]}',
    );
    expect(explanation.write[0].latex).toBe('3 \\times 3 = 9');
  });
});
