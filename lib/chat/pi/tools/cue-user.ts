import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type, type Static } from 'typebox';
import type { StatelessEvent } from '@/lib/types/chat';
import { normalizeCueUserOptions } from '@/lib/chat/cue-user-options';
import { encodeVisualiseOffer, isVisualiseOffer } from '@/lib/visualise/offer';

// Length and count bounds are guidance for the model, not schema constraints:
// an over-limit call is normalized in execute (trimmed, capped, deduplicated)
// instead of being rejected by argument validation and losing the cue.
const CueUserParams = Type.Object({
  prompt: Type.Optional(
    Type.String({
      description:
        'Optional short prompt for handing the turn back to the user (at most 240 characters; longer text is truncated).',
    }),
  ),
  options: Type.Optional(
    Type.Array(Type.String(), {
      description:
        'Two to four short, mutually exclusive suggested replies, each at most 60 characters. Omit for open-ended questions. Extra, duplicate, empty or over-long items are dropped or truncated.',
    }),
  ),
  visualiseTopic: Type.Optional(
    Type.String({
      description:
        'Optional. Set it when the learner asks to see an idea (for example "show me this visually", "can I see a picture of it", "draw it for me"), or seems stuck on an idea that a short animated step-by-step video would explain better than more words (a graph, a geometric picture, a process or a multi-step method in maths or science). A few words naming exactly that idea, e.g. "partial fractions with repeated factors" or "how a catalyst lowers activation energy". The learner gets a "Show me visually" choice that makes the video and adds it to the classroom after the current slide. Omit it otherwise.',
    }),
  ),
});

type CueUserParams = Static<typeof CueUserParams>;

type CueUserSkipReason =
  | 'no_agent_turns'
  | 'no_substantive_teacher_turn'
  | 'no_substantive_teaching_turn';

export function buildCueUserTool(opts: {
  cueUser: (data: Extract<StatelessEvent, { type: 'cue_user' }>['data']) => Promise<boolean>;
  getLastAgentId: () => string | undefined;
  canCueUser?: () => boolean;
  cueUserSkipReason?: CueUserSkipReason;
  isSessionClosed?: () => boolean;
}): AgentTool<typeof CueUserParams> {
  return {
    name: 'cue_user',
    label: 'Cue user',
    description:
      'Hand the classroom turn back to the user after the useful classroom agent turns are complete.',
    parameters: CueUserParams,
    executionMode: 'sequential',
    execute: async (_toolCallId: string, params: CueUserParams) => {
      if (opts.isSessionClosed?.()) {
        return {
          content: [
            {
              type: 'text',
              text: 'The classroom session is already closed. Do not cue the user again.',
            },
          ],
          details: { emitted: false, skipped: true, reason: 'session_closed' },
        };
      }

      if (opts.canCueUser && !opts.canCueUser()) {
        const reason = opts.cueUserSkipReason ?? 'no_agent_turns';
        return {
          content: [
            {
              type: 'text',
              text:
                reason === 'no_substantive_teacher_turn'
                  ? 'Call the teacher for a visible answer before cueing the user.'
                  : reason === 'no_substantive_teaching_turn'
                    ? 'Call the teacher or teaching assistant for a visible answer before cueing the user.'
                    : 'Call at least one classroom agent before cueing the user.',
            },
          ],
          details: { emitted: false, skipped: true, reason },
        };
      }

      const offer = params.visualiseTopic ? encodeVisualiseOffer(params.visualiseTopic) : undefined;
      const replies = params.options?.filter((option) => !isVisualiseOffer(option));
      const options = normalizeCueUserOptions(offer ? [offer, ...(replies ?? [])] : replies);
      const fromAgentId = opts.getLastAgentId();
      const prompt = params.prompt?.trim().slice(0, 240);
      const emitted = await opts.cueUser({
        ...(fromAgentId ? { fromAgentId } : {}),
        ...(prompt ? { prompt } : {}),
        ...(options ? { options } : {}),
      });
      return {
        content: [
          {
            type: 'text',
            text: emitted
              ? 'The user has been cued for the next classroom turn.'
              : 'The user was already cued for this classroom turn.',
          },
        ],
        details: { emitted },
      };
    },
  };
}
