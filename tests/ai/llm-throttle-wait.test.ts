/**
 * Bedrock's "Too many requests" passes after some seconds: a call waits and
 * asks again instead of failing. The provider is real; only its HTTP
 * transport is replaced.
 */
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createOpenAI } from '@ai-sdk/openai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/usage-storage', () => ({ recordUsage: vi.fn(async () => undefined) }));

import { callLLM, streamLLM } from '@/lib/ai/llm';
import { attachModelFallback } from '@/lib/ai/model-fallbacks';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const refused = async () => json({ message: 'Too many requests, please wait.' }, 429);
const answered = async () =>
  json({
    output: { message: { role: 'assistant', content: [{ text: 'ok' }] } },
    stopReason: 'end_turn',
    metrics: { latencyMs: 1 },
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  });

const transport = vi.fn<() => Promise<Response>>();
const bedrock = () =>
  createAmazonBedrock({
    region: 'eu-north-1',
    apiKey: 'test-key',
    fetch: transport as unknown as typeof fetch,
  })('global.moonshotai.kimi-k3.1');

const call = (source = 'test', abortSignal?: AbortSignal) =>
  callLLM({ model: bedrock(), prompt: 'Hello', maxRetries: 0, abortSignal }, source);

describe('a call Bedrock throttles', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    transport.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('waits and asks again until it is answered', async () => {
    transport
      .mockImplementationOnce(refused)
      .mockImplementationOnce(refused)
      .mockImplementation(answered);
    const result = call();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(transport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await result).text).toBe('ok');
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it('gives up with the refusal after its last wait', async () => {
    transport.mockImplementation(refused);
    const result = expect(call()).rejects.toMatchObject({ statusCode: 429 });
    await vi.advanceTimersByTimeAsync(90_000);
    await result;
    expect(transport).toHaveBeenCalledTimes(5);
  });

  it('stops waiting when the caller aborts', async () => {
    transport.mockImplementation(refused);
    const abort = new AbortController();
    const result = expect(call('test', abort.signal)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1_000);
    abort.abort();
    await vi.advanceTimersByTimeAsync(0);
    await result;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  const streamError = async (model: ReturnType<typeof bedrock>) => {
    const result = streamLLM({ model, prompt: 'Hello', maxRetries: 0 }, 'test');
    for await (const part of result.fullStream) if (part.type === 'error') return part.error;
    return undefined;
  };

  it('waits when streaming, also for a slot whose fallback is empty', async () => {
    transport.mockImplementation(refused);
    const slotModel = bedrock();
    attachModelFallback(slotModel, async () => null);
    for (const model of [bedrock(), slotModel]) {
      transport.mockClear();
      const error = streamError(model);
      await vi.advanceTimersByTimeAsync(90_000);
      expect(await error).toMatchObject({ statusCode: 429 });
      expect(transport).toHaveBeenCalledTimes(5);
    }
  });

  it('goes straight to a fallback model instead of waiting', async () => {
    const backup = vi.fn(answered);
    const model = bedrock();
    attachModelFallback(model, async () => ({
      model: createAmazonBedrock({
        region: 'eu-north-1',
        apiKey: 'test-key',
        fetch: backup as unknown as typeof fetch,
      })('backup'),
      modelString: 'bedrock:backup',
    }));
    transport.mockImplementation(refused);
    const result = await callLLM({ model, prompt: 'Hello', maxRetries: 0 }, 'test');
    expect(result.text).toBe('ok');
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('answers a model check at once', async () => {
    transport.mockImplementation(refused);
    await expect(call('verify-model')).rejects.toMatchObject({ statusCode: 429 });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('leaves other failures and other providers alone', async () => {
    transport.mockImplementation(async () => json({ message: 'bad request' }, 400));
    await expect(call()).rejects.toMatchObject({ statusCode: 400 });
    transport.mockReset().mockImplementation(refused);
    const openai = createOpenAI({ apiKey: 'k', fetch: transport as unknown as typeof fetch });
    await expect(
      callLLM({ model: openai.chat('gpt-4o-mini'), prompt: 'Hello', maxRetries: 0 }, 'test'),
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
