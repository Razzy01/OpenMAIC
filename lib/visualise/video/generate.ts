/**
 * Makes one Visualise video: script -> voice timings -> draw every scene ->
 * HyperFrames check -> fixes -> (image models) look at the frames -> the best
 * version. The model, the checker, the voice and the image review are all
 * injected, so the loop works with any configured provider, the checker can be
 * the local CLI or the render service, and tests can drive it with canned
 * replies.
 */
import type { CallModel } from '../generate';
import { VisualiseGenerationError } from '../generate';
import { extractJson } from '../validate';
import { FIX_HINTS, sceneFindings, type Finding } from './findings';
import { emptyFrameFindings, stepEnds } from './frames';
import { buildPage, CLASSROOM_ASSETS, type PageAssets, type SceneParts } from './page';
import {
  drawSystemPrompt,
  LOOK_INSTRUCTIONS,
  parseBlocks,
  sceneBrief,
  scriptRepairPrompt,
  scriptSystemPrompt,
  scriptUserPrompt,
  showBlocks,
  type VideoRequest,
} from './prompts';
import { timeScript, validateScript, type TimedScript, type VideoScript } from './script';
import type { VisualiseSkill } from './skill';
import { staticProblems, syntaxProblem } from './static-check';

export interface VideoChecker {
  /** Where pages built for this checker load KaTeX and GSAP from. */
  assets: PageAssets;
  /** `hyperframes check` findings for a page, also sampled at the given seconds. */
  check(html: string, seconds?: number[]): Promise<Finding[]>;
  /** PNG frames of a page at the given seconds. */
  snapshot(html: string, seconds: number[]): Promise<Uint8Array[]>;
  /** How much of the drawing area each frame at the given seconds shows (0..1). */
  frames?(html: string, seconds: number[]): Promise<number[]>;
}

/** A model call with images, for models that can see them. */
export type LookModel = (system: string, prompt: string, images: Uint8Array[]) => Promise<string>;

export type VideoStage = 'script' | 'voice' | 'draw' | 'check' | 'look' | 'done';

export interface VideoDeps {
  skill: VisualiseSkill;
  callModel: CallModel;
  checker: VideoChecker;
  /** Only when the configured model can see images; text-only models skip the look. */
  lookModel?: LookModel;
  /** Seconds of the voice clip for one spoken line; estimated from words when absent. */
  measureSpeech?: (say: string) => Promise<number>;
  onProgress?: (stage: VideoStage, detail?: string) => void;
  signal?: AbortSignal;
}

export interface VideoLimits {
  scriptAttempts: number;
  drawAttempts: number;
  checkRounds: number;
  lookRounds: number;
  /** Model replies in the whole job. */
  modelCalls: number;
  /** Wall-clock time for the whole job. */
  timeMs: number;
}

export const DEFAULT_VIDEO_LIMITS: VideoLimits = {
  scriptAttempts: 3,
  drawAttempts: 3,
  checkRounds: 3,
  lookRounds: 1,
  modelCalls: 30,
  timeMs: 8 * 60_000,
};

export interface VideoResult {
  script: VideoScript;
  timed: TimedScript;
  /** Each scene's css, html and js; rebuild the page for any destination with buildPage. */
  drawn: SceneParts[];
  /** The page for the classroom player. */
  html: string;
  /** Check findings of the version returned. */
  findings: Finding[];
  errors: number;
  warnings: number;
  modelCalls: number;
  log: string[];
}

class Budget {
  calls = 0;
  private readonly deadline: number;
  constructor(
    private readonly limits: VideoLimits,
    private readonly signal?: AbortSignal,
  ) {
    this.deadline = Date.now() + limits.timeMs;
  }
  /** True while another model call fits in the budget. */
  get open() {
    return !this.signal?.aborted && this.calls < this.limits.modelCalls && Date.now() < this.deadline;
  }
  take() {
    if (this.signal?.aborted) throw new VisualiseGenerationError('The video job was cancelled', []);
    if (!this.open) throw new VisualiseGenerationError('The video job ran out of its time or model-call budget', []);
    this.calls++;
  }
}

const score = (findings: Finding[]) => ({
  errors: findings.filter((f) => f.severity === 'error').length,
  warnings: findings.filter((f) => f.severity === 'warning').length,
});
const better = (a: { errors: number; warnings: number }, b: { errors: number; warnings: number }) =>
  a.errors < b.errors || (a.errors === b.errors && a.warnings < b.warnings);

export async function generateVideo(
  request: VideoRequest,
  deps: VideoDeps,
  limits: VideoLimits = DEFAULT_VIDEO_LIMITS,
): Promise<VideoResult> {
  const budget = new Budget(limits, deps.signal);
  const log: string[] = [];
  const progress = deps.onProgress ?? (() => {});
  const ask = async (system: string, prompt: string) => {
    budget.take();
    return deps.callModel(system, prompt);
  };

  // 1. Script, with its own repair loop.
  progress('script');
  const scriptSystem = scriptSystemPrompt(deps.skill);
  let prompt = scriptUserPrompt(request);
  let script: VideoScript | undefined;
  let problems: string[] = [];
  for (let attempt = 1; attempt <= limits.scriptAttempts && !script; attempt++) {
    const reply = await ask(scriptSystem, prompt);
    let raw: unknown;
    try {
      raw = extractJson(reply);
    } catch (error) {
      problems = [`The reply was not valid JSON (${error instanceof Error ? error.message : String(error)})`];
      prompt = scriptRepairPrompt(request, reply, problems);
      continue;
    }
    const checked = validateScript(raw);
    if (checked.ok) script = checked.script;
    else {
      problems = checked.problems;
      log.push(`script attempt ${attempt}: ${problems.join('; ')}`);
      prompt = scriptRepairPrompt(request, reply, problems);
    }
  }
  if (!script) {
    throw new VisualiseGenerationError(
      `The model could not write a valid video script in ${limits.scriptAttempts} attempts`,
      problems,
    );
  }

  // 2. Voice: each clip's length sets its step's timing.
  progress('voice');
  const steps = script.scenes.flatMap((scene) => scene.steps);
  const speech = deps.measureSpeech
    ? await Promise.all(steps.map((step) => deps.measureSpeech!(step.say).catch(() => 0)))
    : [];
  const timed = timeScript(script, speech);
  log.push(`script: ${timed.scenes.length} scenes, ${steps.length} steps, ${timed.total}s, kind ${script.kind}`);

  // 3. Draw every scene (in parallel), with the checks that need no browser.
  progress('draw');
  const drawSystem = drawSystemPrompt(deps.skill);
  const brief = (n: number) => sceneBrief(script!, timed, timed.scenes[n], request);
  async function drawScene(i: number): Promise<SceneParts> {
    let user = `${brief(i)}\n\nWrite the three blocks.`;
    let last: SceneParts | undefined;
    let lastProblems: string[] = [];
    for (let attempt = 1; attempt <= limits.drawAttempts; attempt++) {
      const reply = await ask(drawSystem, user);
      try {
        const parts = parseBlocks(reply);
        const found = staticProblems(script!, timed.scenes[i], parts);
        if (!found.length) return parts;
        if (!syntaxProblem(parts.js)) last = parts;
        lastProblems = found;
        user = `${brief(i)}\n\nYour previous blocks:\n${showBlocks(parts)}\n\nProblems:\n${found.map((p) => `- ${p}`).join('\n')}\nReply with the three corrected blocks.`;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        lastProblems = [`${reason} (reply of ${reply.length} characters)`];
        user = `${brief(i)}\n\nYour previous reply could not be used: ${reason}. Reply with exactly the three fenced blocks.`;
      }
    }
    // Small leftover problems are better than no scene; broken code is not.
    if (last) return last;
    throw new VisualiseGenerationError(`Scene ${i + 1} could not be drawn`, lastProblems);
  }
  const drawn = await Promise.all(timed.scenes.map((_, i) => drawScene(i)));

  // 4. Check, send each scene only its own problems, keep the best version.
  const page = (parts: SceneParts[], assets: PageAssets) =>
    buildPage(timed, parts, { topic: script!.title, language: request.language, assets });
  // HyperFrames' findings plus frames that went blank, both at every step end.
  const times = stepEnds(timed);
  const inspect = async (parts: SceneParts[]) => {
    const html = page(parts, deps.checker.assets);
    const [findings, shares] = await Promise.all([
      deps.checker.check(html, times),
      deps.checker.frames?.(html, times).catch((error: unknown) => {
        log.push(`frame check skipped: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }),
    ]);
    if (!shares) return findings;
    if (shares.length !== times.length) {
      log.push(`frame check skipped: ${shares.length} frames for ${times.length} times`);
      return findings;
    }
    return [...findings, ...emptyFrameFindings(timed, shares)];
  };
  let best = { drawn: [...drawn], findings: [] as Finding[], ...score([]) };
  for (let round = 1; round <= limits.checkRounds; round++) {
    progress('check', `round ${round}`);
    const findings = await inspect(drawn);
    const now = score(findings);
    if (round === 1 || better(now, best)) best = { drawn: [...drawn], findings, ...now };
    const perScene = timed.scenes.map((scene, i) => sceneFindings(findings, scene, drawn[i]));
    log.push(`check ${round}: ${now.errors} errors, ${now.warnings} warnings (by scene: ${perScene.map((l) => l.length).join('/')})`);
    if (perScene.every((lines) => lines.length === 0) || round === limits.checkRounds || !budget.open) break;
    await Promise.all(
      timed.scenes.map(async (_, i) => {
        if (!perScene[i].length || !budget.open) return;
        const reply = await ask(
          drawSystem,
          `${brief(i)}\n\nYour current blocks:\n${showBlocks(drawn[i])}\n\nHyperFrames check found these problems in this scene:\n${perScene[i]
            .slice(0, 20)
            .join('\n')}\n\n${FIX_HINTS}\n\nKeep the same drawing and timing; fix every problem. Reply with the three corrected blocks.`,
        );
        try {
          const next = parseBlocks(reply);
          if (!staticProblems(script!, timed.scenes[i], next).length) drawn[i] = next;
        } catch {
          // keep the current version
        }
      }),
    );
  }

  // 5. Look (image models only): review each scene's frames and fix ugly ones.
  if (deps.lookModel) {
    for (let round = 1; round <= limits.lookRounds && budget.open; round++) {
      progress('look', `round ${round}`);
      const looked = [...best.drawn];
      const html = page(looked, deps.checker.assets);
      for (const [i, scene] of timed.scenes.entries()) {
        if (!budget.open) break;
        const seconds = scene.steps.map((s) => Math.round(Math.max(s.start + 0.2, s.end - 0.4) * 10) / 10);
        try {
          const images = await deps.checker.snapshot(html, seconds);
          budget.take();
          const reply = await deps.lookModel(
            drawSystem,
            `${brief(i)}\n\nYour current blocks:\n${showBlocks(looked[i])}\n\n${LOOK_INSTRUCTIONS}\nReply with the three blocks.`,
            images,
          );
          const next = parseBlocks(reply);
          if (!staticProblems(script, scene, next).length) looked[i] = next;
        } catch (error) {
          log.push(`look scene ${scene.n}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      const findings = await inspect(looked);
      const now = score(findings);
      log.push(`after look ${round}: ${now.errors} errors, ${now.warnings} warnings`);
      // The look fixes what the checker can't see; it must not add what it can.
      if (now.errors <= best.errors) best = { drawn: looked, findings, ...now };
    }
  }

  progress('done');
  return {
    script,
    timed,
    drawn: best.drawn,
    html: page(best.drawn, CLASSROOM_ASSETS),
    findings: best.findings,
    errors: best.errors,
    warnings: best.warnings,
    modelCalls: budget.calls,
    log,
  };
}
