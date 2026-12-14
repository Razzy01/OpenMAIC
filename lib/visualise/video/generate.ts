/**
 * Makes one Visualise video: script -> voice timings -> draw every scene ->
 * HyperFrames check -> fixes -> (image models) look at the frames -> the best
 * version. The model, the checker, the voice and the image review are all
 * injected, so the loop works with any configured provider, the checker can be
 * the local CLI or the render service, and tests can drive it with canned
 * replies.
 */
import type { CallModel, CallOptions } from '../generate';
import { VisualiseGenerationError } from '../generate';
import { extractJson } from '../validate';
import { boardProblems, compileBoard, parseBoard } from './board';
import {
  BOARD_FIX_HINTS,
  BOARD_LOOK_INSTRUCTIONS,
  boardBrief,
  boardSystemPrompt,
  showBoard,
} from './board-prompts';
import { FIX_HINTS, sceneFindings, type Finding } from './findings';
import { emptyFrameFindings, stepEnds } from './frames';
import {
  buildPage,
  CLASSROOM_ASSETS,
  type PageAssets,
  type PageTheme,
  type SceneParts,
} from './page';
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
import {
  timeScript,
  validateScript,
  type TimedScene,
  type TimedScript,
  type VideoScript,
} from './script';
import type { VisualiseSkill } from './skill';
import { prefixIds, staticProblems, syntaxProblem } from './static-check';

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
export type LookModel = (
  system: string,
  prompt: string,
  images: Uint8Array[],
  options?: CallOptions,
) => Promise<string>;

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
  checkRounds: 4,
  lookRounds: 1,
  modelCalls: 30,
  timeMs: 15 * 60_000, // made in the background; thinking models need the room
};

export interface VideoResult {
  script: VideoScript;
  timed: TimedScript;
  /** Each scene's css, html and js; rebuild the page for any destination with buildPage. */
  drawn: SceneParts[];
  /** How the page is drawn: paper for diagrams, the board for worked maths. */
  theme: PageTheme;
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
    return (
      !this.signal?.aborted && this.calls < this.limits.modelCalls && Date.now() < this.deadline
    );
  }
  take() {
    if (this.signal?.aborted) throw new VisualiseGenerationError('The video job was cancelled', []);
    if (!this.open)
      throw new VisualiseGenerationError(
        'The video job ran out of its time or model-call budget',
        [],
      );
    this.calls++;
  }
}

/** One scene as the model wrote it: the page parts, and the text we show it back. */
interface Drawing {
  parts: SceneParts;
  source: string;
}

/**
 * How the model draws a scene. A diagram is written as css, html and js blocks;
 * worked maths is a JSON board we lay out ourselves (board.ts).
 */
interface SceneFormat {
  theme: PageTheme;
  system: string;
  brief(i: number): string;
  /** Problems found without a browser; drawing is undefined when the reply can't be used at all. */
  read(reply: string, i: number): { drawing?: Drawing; problems: string[] };
  write: string;
  correct: string;
  hints: string;
  look: string;
}

function blocksFormat(
  skill: VisualiseSkill,
  script: VideoScript,
  timed: TimedScript,
  request: VideoRequest,
): SceneFormat {
  return {
    theme: 'paper',
    system: drawSystemPrompt(skill),
    brief: (i) => sceneBrief(script, timed, timed.scenes[i], request),
    read(reply, i) {
      let parts: SceneParts;
      try {
        parts = prefixIds(parseBlocks(reply), timed.scenes[i].n);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return {
          problems: [
            `${reason} (reply of ${reply.length} characters); reply with exactly the three fenced blocks`,
          ],
        };
      }
      const problems = staticProblems(script, timed.scenes[i], parts);
      // Broken code is never used, even as a last resort.
      return {
        drawing: syntaxProblem(parts.js) ? undefined : { parts, source: showBlocks(parts) },
        problems,
      };
    },
    write: 'Write the three blocks.',
    correct: 'Reply with the three corrected blocks.',
    hints: FIX_HINTS,
    look: `${LOOK_INSTRUCTIONS}\nReply with the three blocks.`,
  };
}

function boardFormat(
  skill: VisualiseSkill,
  script: VideoScript,
  timed: TimedScript,
  request: VideoRequest,
): SceneFormat {
  const says = (scene: TimedScene) => scene.steps.map((step) => step.say);
  return {
    theme: 'board',
    system: boardSystemPrompt(skill),
    brief: (i) => boardBrief(script, timed, timed.scenes[i], request),
    read(reply, i) {
      const scene = timed.scenes[i];
      const parsed = parseBoard(reply);
      if (!parsed.ok) return { problems: parsed.problems };
      return {
        drawing: {
          parts: compileBoard(parsed.board, scene, says(scene)),
          source: showBoard(parsed.board),
        },
        problems: boardProblems(parsed.board, scene),
      };
    },
    write: 'Fill in the board: reply with the JSON only.',
    correct: 'Reply with the corrected board JSON only.',
    hints: BOARD_FIX_HINTS,
    look: `${BOARD_LOOK_INSTRUCTIONS}\nReply with the board JSON only.`,
  };
}

const score = (findings: Finding[]) => ({
  errors: findings.filter((f) => f.severity === 'error').length,
  warnings: findings.filter((f) => f.severity === 'warning').length,
});
const better = (a: { errors: number; warnings: number }, b: { errors: number; warnings: number }) =>
  a.errors < b.errors || (a.errors === b.errors && a.warnings < b.warnings);
/** One scene's score, from its own finding lines ("- [error] ..."). */
const sceneScore = (lines: string[]) => ({
  errors: lines.filter((line) => line.startsWith('- [error]')).length,
  warnings: lines.filter((line) => line.startsWith('- [warning]')).length,
});

export async function generateVideo(
  request: VideoRequest,
  deps: VideoDeps,
  limits: VideoLimits = DEFAULT_VIDEO_LIMITS,
): Promise<VideoResult> {
  const budget = new Budget(limits, deps.signal);
  const log: string[] = [];
  const progress = deps.onProgress ?? (() => {});
  // A model that thinks too long can spend its whole reply thinking and answer
  // nothing. Then ask again at once with little thinking, and keep it little for
  // the rest of the job: the same model will do it again.
  let lean = false;
  const leanOptions = (): CallOptions | undefined => (lean ? { lessThinking: true } : undefined);
  const ask = async (system: string, prompt: string) => {
    budget.take();
    const reply = await deps.callModel(system, prompt, leanOptions());
    if (reply.trim() || lean || !budget.open) return reply;
    lean = true;
    log.push('empty reply (the thinking used the whole reply): asking again with less thinking');
    budget.take();
    return deps.callModel(system, prompt, leanOptions());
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
      problems = [
        `The reply was not valid JSON (${error instanceof Error ? error.message : String(error)})`,
      ];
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
  log.push(
    `script: ${timed.scenes.length} scenes, ${steps.length} steps, ${timed.total}s, kind ${script.kind}`,
  );

  // 3. Draw every scene (in parallel), with the checks that need no browser.
  progress('draw');
  const format =
    script.kind === 'maths'
      ? boardFormat(deps.skill, script, timed, request)
      : blocksFormat(deps.skill, script, timed, request);
  const drawSystem = format.system;
  const brief = format.brief;
  async function drawScene(i: number): Promise<Drawing> {
    let user = `${brief(i)}\n\n${format.write}`;
    let last: Drawing | undefined;
    let lastProblems: string[] = [];
    for (let attempt = 1; attempt <= limits.drawAttempts; attempt++) {
      const reply = await ask(drawSystem, user);
      const { drawing, problems: found } = format.read(reply, i);
      if (drawing && !found.length) return drawing;
      if (drawing) last = drawing;
      lastProblems = found;
      log.push(`draw scene ${i + 1} attempt ${attempt}: ${found.slice(0, 4).join('; ')}`);
      user = drawing
        ? `${brief(i)}\n\nYour previous answer:\n${drawing.source}\n\nProblems:\n${found.map((p) => `- ${p}`).join('\n')}\n${format.correct}`
        : `${brief(i)}\n\nYour previous reply could not be used: ${found.join('; ')}. ${format.correct}`;
    }
    // Small leftover problems are better than no scene; broken code is not.
    if (last) return last;
    throw new VisualiseGenerationError(`Scene ${i + 1} could not be drawn`, lastProblems);
  }
  const drawings = await Promise.all(timed.scenes.map((_, i) => drawScene(i)));
  const drawn = drawings.map((d) => d.parts);
  const sources = drawings.map((d) => d.source);

  // 4. Check, send each scene only its own problems, keep the best version.
  const page = (parts: SceneParts[], assets: PageAssets, audit?: { t: number; n: number }[]) =>
    buildPage(timed, parts, {
      topic: script!.title,
      language: request.language,
      assets,
      theme: format.theme,
      audit,
    });
  // HyperFrames' findings plus frames that went blank, both at every step end.
  const times = stepEnds(timed);
  // Drawn diagrams also get the label audit (the board lays out its own labels).
  const scenesAt = timed.scenes.flatMap((scene) => scene.steps.map(() => scene.n));
  const audit = format.theme === 'paper' ? times.map((t, i) => ({ t, n: scenesAt[i] })) : undefined;
  const inspect = async (parts: SceneParts[]) => {
    const html = page(parts, deps.checker.assets, audit);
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
  let best = { drawn: [...drawn], sources: [...sources], findings: [] as Finding[], ...score([]) };
  // A repair can mend one scene and spoil another: keep each scene's best
  // version on its own, so one bad fix never costs the other scenes theirs.
  const bestScene = drawn.map((parts, i) => ({
    parts,
    source: sources[i],
    errors: Infinity,
    warnings: Infinity,
  }));
  for (let round = 1; round <= limits.checkRounds; round++) {
    progress('check', `round ${round}`);
    const findings = await inspect(drawn);
    const now = score(findings);
    if (round === 1 || better(now, best))
      best = { drawn: [...drawn], sources: [...sources], findings, ...now };
    const perScene = timed.scenes.map((scene, i) => sceneFindings(findings, scene, drawn[i]));
    perScene.forEach((lines, i) => {
      const mine = sceneScore(lines);
      if (better(mine, bestScene[i]))
        bestScene[i] = { parts: drawn[i], source: sources[i], ...mine };
    });
    log.push(
      `check ${round}: ${now.errors} errors, ${now.warnings} warnings (by scene: ${perScene.map((l) => l.length).join('/')})`,
    );
    if (
      perScene.every((lines) => lines.length === 0) ||
      round === limits.checkRounds ||
      !budget.open
    )
      break;
    await Promise.all(
      timed.scenes.map(async (_, i) => {
        if (!perScene[i].length || !budget.open) return;
        const reply = await ask(
          drawSystem,
          `${brief(i)}\n\nYour current answer:\n${sources[i]}\n\nHyperFrames check found these problems in this scene:\n${perScene[
            i
          ]
            .slice(0, 20)
            .join(
              '\n',
            )}\n\n${format.hints}\n\nKeep the same drawing and timing; fix every problem. ${format.correct}`,
        );
        // Only a fix with no problems of its own replaces the current version.
        const { drawing, problems: found } = format.read(reply, i);
        if (drawing && !found.length) {
          drawn[i] = drawing.parts;
          sources[i] = drawing.source;
        }
      }),
    );
  }

  // The best version of each scene, put together: checked once more, and kept
  // when it is at least as good as the best whole version.
  if (bestScene.some((b, i) => b.parts !== best.drawn[i])) {
    const mixed = bestScene.map((b) => b.parts);
    const findings = await inspect(mixed);
    const now = score(findings);
    log.push(`best of each scene: ${now.errors} errors, ${now.warnings} warnings`);
    if (!better(best, now))
      best = { drawn: mixed, sources: bestScene.map((b) => b.source), findings, ...now };
  }

  // 5. Look (image models only): review each scene's frames and fix ugly ones.
  if (deps.lookModel) {
    for (let round = 1; round <= limits.lookRounds && budget.open; round++) {
      progress('look', `round ${round}`);
      const looked = [...best.drawn];
      const lookedSources = [...best.sources];
      const html = page(looked, deps.checker.assets);
      for (const [i, scene] of timed.scenes.entries()) {
        if (!budget.open) break;
        const seconds = scene.steps.map(
          (s) => Math.round(Math.max(s.start + 0.2, s.end - 0.4) * 10) / 10,
        );
        try {
          const images = await deps.checker.snapshot(html, seconds);
          budget.take();
          const reply = await deps.lookModel(
            drawSystem,
            `${brief(i)}\n\nYour current answer:\n${lookedSources[i]}\n\n${format.look}`,
            images,
            leanOptions(),
          );
          const { drawing, problems: found } = format.read(reply, i);
          if (!drawing) throw new Error(found.join('; '));
          if (!found.length) {
            looked[i] = drawing.parts;
            lookedSources[i] = drawing.source;
          }
        } catch (error) {
          log.push(
            `look scene ${scene.n}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const findings = await inspect(looked);
      const now = score(findings);
      log.push(`after look ${round}: ${now.errors} errors, ${now.warnings} warnings`);
      // The look fixes what the checker can't see; it must not add what it can.
      if (now.errors <= best.errors)
        best = { drawn: looked, sources: lookedSources, findings, ...now };
    }
  }

  progress('done');
  return {
    script,
    timed,
    drawn: best.drawn,
    theme: format.theme,
    html: page(best.drawn, CLASSROOM_ASSETS),
    findings: best.findings,
    errors: best.errors,
    warnings: best.warnings,
    modelCalls: budget.calls,
    log,
  };
}
