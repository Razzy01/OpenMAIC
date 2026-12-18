/**
 * Visualise video — real-model run over the stage-1 topics.
 *
 * For each topic it runs the generator (script -> timings -> draw -> check ->
 * fixes -> look when the model can see images) with the app's own model call
 * and the local HyperFrames CLI, then saves the page, the log and one frame at
 * the end of every step.
 *
 * Required env:
 *   EVAL_VISUALISE_MODEL   e.g. deepseek:deepseek-v4-flash, anthropic:claude-..., google:gemini-...
 * Optional:
 *   EVAL_VISUALISE_KEY_ENV the NAME of the variable holding the provider key, when the
 *                          provider is not configured in the model settings (e.g.
 *                          DEEPSEEK_API_KEY with --env-file=.env.local); the key itself
 *                          never goes on the command line
 *   EVAL_VISUALISE_BASE_URL an OpenAI-compatible address for the provider, e.g.
 *                          https://integrate.api.nvidia.com/v1 with openai:<model id>
 *   EVAL_VISUALISE_MINUTES the job's time limit in minutes (default 15); free
 *                          endpoints can be slow
 *   EVAL_VISUALISE_LOOK=0  skip the image review even when the model can see images
 *   EVAL_VISUALISE_THINKING=off  turn the model's thinking off (on: the model's default)
 *   EVAL_VISUALISE_CHECKER=service  check on the render service at RENDER_SERVICE_URL
 *                          (as production does) instead of the local CLI
 *
 * Usage:
 *   EVAL_VISUALISE_MODEL=<provider:model> pnpm eval:visualise-video [topic ...]
 *
 * Output: eval/visualise-video/results/<model>/<timestamp>/<topic>/
 */
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { streamLLM } from '@/lib/ai/llm';
import type { CallOptions } from '@/lib/visualise/generate';
import { createCliChecker, LOCAL_ASSETS } from '@/lib/visualise/video/cli-checker';
import { renderServiceChecker } from '@/lib/visualise/video/service-checker';
import {
  DEFAULT_VIDEO_LIMITS,
  generateVideo,
  type LookModel,
} from '@/lib/visualise/video/generate';
import { buildPage } from '@/lib/visualise/video/page';
import { loadVisualiseSkill } from '@/lib/visualise/video/skill';
import { getModel, parseModelString } from '@/lib/ai/providers';
import { createRunDir } from '../shared/run-dir';
import { TOPICS } from './topics';

const OUTPUT_DIR = 'eval/visualise-video/results';

async function main() {
  const wanted = process.argv.slice(2);
  const topics = wanted.length ? TOPICS.filter((t) => wanted.includes(t.slug)) : TOPICS;
  if (!topics.length)
    throw new Error(`No such topic. Topics: ${TOPICS.map((t) => t.slug).join(', ')}`);

  const modelString = process.env.EVAL_VISUALISE_MODEL;
  if (!modelString) throw new Error('Set EVAL_VISUALISE_MODEL, e.g. deepseek:deepseek-chat');
  const keyEnv = process.env.EVAL_VISUALISE_KEY_ENV;
  // The eval names its own model: built directly, not from the deployment's slots.
  const { providerId, modelId } = parseModelString(modelString);
  const resolved = getModel({
    providerId,
    modelId,
    apiKey: (keyEnv ? process.env[keyEnv] : undefined) ?? '',
    baseUrl: process.env.EVAL_VISUALISE_BASE_URL || undefined,
  });
  const { model } = resolved;
  const serverManaged = false;
  const thinkingOff = process.env.EVAL_VISUALISE_THINKING === 'off';
  const thinkingConfig = thinkingOff ? { enabled: false } : undefined;
  // Thinking spends output tokens before the blocks are written: leave room for both.
  const maxOutputTokens = thinkingOff ? 12_000 : 32_000;
  const canSee =
    Boolean(resolved.modelInfo?.capabilities?.vision) && process.env.EVAL_VISUALISE_LOOK !== '0';
  const minutes = Number(process.env.EVAL_VISUALISE_MINUTES);
  const limits =
    minutes > 0 ? { ...DEFAULT_VIDEO_LIMITS, timeMs: minutes * 60_000 } : DEFAULT_VIDEO_LIMITS;
  const runDir = createRunDir(OUTPUT_DIR, modelString);
  const skill = loadVisualiseSkill();
  const usage = { input: 0, output: 0 };
  const count = (u: { inputTokens?: number; outputTokens?: number } | undefined) => {
    usage.input += u?.inputTokens ?? 0;
    usage.output += u?.outputTokens ?? 0;
  };

  // Replies are streamed: a long script or board can take minutes, and some
  // gateways (NVIDIA's free endpoints) cut off a request that sends nothing for
  // five minutes.
  // lessThinking: the model's thinking used up a whole reply; answer without it.
  const callSettings = (options?: CallOptions) =>
    options?.lessThinking
      ? { thinking: { enabled: false }, maxOutputTokens: 12_000 }
      : { thinking: thinkingConfig, maxOutputTokens };
  const callModel = async (system: string, prompt: string, options?: CallOptions) => {
    const settings = callSettings(options);
    const reply = streamLLM(
      { model, system, prompt, maxOutputTokens: settings.maxOutputTokens },
      'visualise',
      settings.thinking,
      { enabled: serverManaged },
    );
    const text = await reply.text;
    count(await reply.totalUsage);
    return text;
  };
  const lookModel: LookModel = async (system, prompt, images, options) => {
    const settings = callSettings(options);
    const reply = streamLLM(
      {
        model,
        system,
        maxOutputTokens: settings.maxOutputTokens,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              ...images.map((image) => ({ type: 'image' as const, image, mediaType: 'image/png' })),
            ],
          },
        ],
      },
      'visualise',
      settings.thinking,
      { enabled: serverManaged },
    );
    const text = await reply.text;
    count(await reply.totalUsage);
    return text;
  };

  // Production checks on the render service; development keeps every check's folder.
  const checkerFor = (dir: string) => {
    if (process.env.EVAL_VISUALISE_CHECKER !== 'service')
      return createCliChecker({ keepIn: path.join(dir, 'checks') });
    const service = renderServiceChecker('visualise-eval');
    if (!service) throw new Error('EVAL_VISUALISE_CHECKER=service needs RENDER_SERVICE_URL');
    return service;
  };

  const require = createRequire(path.join(process.cwd(), 'package.json'));
  const katexDist = path.dirname(require.resolve('katex/dist/katex.min.js'));
  const summary: string[] = [
    `# Visualise video run`,
    ``,
    `Model: ${modelString}${canSee ? ' (with image review)' : ' (text only, no image review)'}`,
    ``,
    `| Topic | Length | Errors | Warnings | Model calls | Time |`,
    `|---|---|---|---|---|---|`,
  ];
  console.log(
    `Model ${modelString}; image review ${canSee ? 'on' : 'off'}; thinking ${thinkingOff ? 'off' : 'default'}; results in ${runDir}`,
  );

  for (const topic of topics) {
    const dir = path.join(runDir, topic.slug);
    await mkdir(dir, { recursive: true });
    const started = Date.now();
    console.log(`== ${topic.slug}`);
    try {
      const result = await generateVideo(
        topic.request,
        {
          skill,
          callModel,
          lookModel: canSee ? lookModel : undefined,
          checker: checkerFor(dir),
          onProgress: (stage, detail) => console.log(`  ${stage}${detail ? ` ${detail}` : ''}`),
        },
        limits,
      );
      const seconds = Math.round((Date.now() - started) / 1000);
      // A page that opens from this folder, and one frame at the end of every step.
      const localPage = buildPage(result.timed, result.drawn, {
        topic: result.script.title,
        language: topic.request.language,
        assets: LOCAL_ASSETS,
        theme: result.theme,
      });
      await writeFile(path.join(dir, 'index.html'), localPage);
      await mkdir(path.join(dir, 'assets'), { recursive: true });
      await cp(katexDist, path.join(dir, 'assets/katex'), { recursive: true });
      await cp(
        path.join(process.cwd(), 'public/vendor/gsap.min.js'),
        path.join(dir, 'assets/gsap.min.js'),
      );
      await writeFile(
        path.join(dir, 'script.json'),
        JSON.stringify({ ...result.script, timed: result.timed }, null, 2),
      );
      await writeFile(path.join(dir, 'findings.json'), JSON.stringify(result.findings, null, 2));
      await writeFile(path.join(dir, 'log.txt'), result.log.join('\n'));
      const ends = result.timed.scenes.flatMap((s) =>
        s.steps.map((step) => Math.round(Math.max(step.start + 0.2, step.end - 0.4) * 10) / 10),
      );
      const frames = await createCliChecker().snapshot(localPage, ends);
      await mkdir(path.join(dir, 'shots'), { recursive: true });
      await Promise.all(
        frames.map((png, i) =>
          writeFile(
            path.join(dir, 'shots', `frame-${String(i).padStart(2, '0')}-at-${ends[i]}s.png`),
            png,
          ),
        ),
      );
      result.log.forEach((line) => console.log(`  ${line}`));
      console.log(
        `  ${result.errors} errors, ${result.warnings} warnings, ${result.modelCalls} calls, ${seconds}s`,
      );
      summary.push(
        `| ${topic.slug} | ${result.timed.total}s | ${result.errors} | ${result.warnings} | ${result.modelCalls} | ${seconds}s |`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const problems = (error as { problems?: string[] }).problems ?? [];
      console.log(`  FAILED: ${message}${problems.length ? `\n  ${problems.join('\n  ')}` : ''}`);
      await writeFile(path.join(dir, 'error.txt'), [message, ...problems].join('\n'));
      summary.push(
        `| ${topic.slug} | failed | | | | ${Math.round((Date.now() - started) / 1000)}s |`,
      );
    }
  }
  summary.push('', `Tokens: ${usage.input} input, ${usage.output} output.`);
  await writeFile(path.join(runDir, 'report.md'), summary.join('\n'));
  console.log(
    `Tokens: ${usage.input} input, ${usage.output} output. Report: ${path.join(runDir, 'report.md')}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
