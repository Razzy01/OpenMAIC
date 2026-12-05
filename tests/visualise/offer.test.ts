import { describe, expect, it } from 'vitest';

import { normalizeCueUserOptions } from '@/lib/chat/cue-user-options';
import { buildCueUserTool } from '@/lib/chat/pi/tools/cue-user';
import { encodeVisualiseOffer, isVisualiseOffer, parseVisualiseOffer } from '@/lib/visualise/offer';

describe('visualise offer chip', () => {
  it('round-trips a topic and fits every consumer’s 60-character bound', () => {
    const label = encodeVisualiseOffer('  partial   fractions ')!;
    expect(isVisualiseOffer(label)).toBe(true);
    expect(parseVisualiseOffer(label)).toBe('partial fractions');
    const long = encodeVisualiseOffer('x'.repeat(200))!;
    expect(long.length).toBeLessThanOrEqual(60);
    expect(normalizeCueUserOptions([long, 'Next'])?.[0]).toBe(long);
    expect(encodeVisualiseOffer('   ')).toBeUndefined();
    expect(parseVisualiseOffer('Show me visually')).toBeUndefined();
  });

  it('keeps a lone offer but still drops a lone ordinary reply', () => {
    const offer = encodeVisualiseOffer('chain rule')!;
    expect(normalizeCueUserOptions([offer])).toEqual([offer]);
    expect(normalizeCueUserOptions(['Only one'])).toBeUndefined();
  });

  it('cue_user puts the offer first, ahead of the model’s replies', async () => {
    const events: { options?: string[] }[] = [];
    const tool = buildCueUserTool({
      getLastAgentId: () => 'teacher',
      cueUser: async (data) => {
        events.push(data);
        return true;
      },
    });
    await tool.execute('c1', {
      prompt: 'Still unsure?',
      options: ['Yes', 'No', 'Another example', 'Go on'],
      visualiseTopic: 'completing the square',
    });
    const options = events[0].options!;
    expect(options).toHaveLength(4);
    expect(parseVisualiseOffer(options[0])).toBe('completing the square');
    expect(options.slice(1)).toEqual(['Yes', 'No', 'Another example']);
  });
});
