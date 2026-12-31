/**
 * The Visualise agent loop: ask the model for a storyboard, check it, and send
 * any problems back for a fix. The model call is injected, so the loop works
 * with whichever provider the `visualise` slot resolves to, and tests can
 * drive it with canned replies.
 */
import { compileStoryboard, type CompiledVisualisation } from './compile';
import {
  VISUALISE_SYSTEM_PROMPT,
  visualiseRepairPrompt,
  visualiseUserPrompt,
  type VisualiseRequest,
} from './prompt';
import type { Storyboard } from './storyboard';
import { extractJson, validateStoryboard } from './validate';

/** Options for one model call. lessThinking: the model's thinking used up the
 * whole reply last time, so think little (or not at all) and answer. */
export interface CallOptions {
  lessThinking?: boolean;
}

export type CallModel = (system: string, prompt: string, options?: CallOptions) => Promise<string>;

export interface VisualisationResult {
  storyboard: Storyboard;
  compiled: CompiledVisualisation;
  /** How many model replies it took (1 = right first time). */
  attempts: number;
}

export class VisualiseGenerationError extends Error {
  constructor(
    message: string,
    readonly problems: string[],
  ) {
    super(message);
  }
}

export const MAX_VISUALISE_ATTEMPTS = 3;

export async function generateVisualisation(
  request: VisualiseRequest,
  callModel: CallModel,
  maxAttempts = MAX_VISUALISE_ATTEMPTS,
): Promise<VisualisationResult> {
  let prompt = visualiseUserPrompt(request);
  let problems: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const reply = await callModel(VISUALISE_SYSTEM_PROMPT, prompt);
    let raw: unknown;
    try {
      raw = extractJson(reply);
    } catch (error) {
      problems = [
        `The reply was not valid JSON (${error instanceof Error ? error.message : String(error)})`,
      ];
      prompt = visualiseRepairPrompt(request, reply, problems);
      continue;
    }

    const checked = validateStoryboard(raw);
    if (checked.ok) {
      return {
        storyboard: checked.storyboard,
        compiled: compileStoryboard(checked.storyboard),
        attempts: attempt,
      };
    }
    problems = checked.problems;
    prompt = visualiseRepairPrompt(request, reply, problems);
  }

  throw new VisualiseGenerationError(
    `The model could not produce a valid storyboard in ${maxAttempts} attempts`,
    problems,
  );
}
