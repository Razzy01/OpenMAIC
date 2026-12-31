import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BrowserSpeechPlayer } from '@/lib/audio/browser-speech-player';
import { speakingSeconds } from '@/lib/visualise/lesson';
import { START_WITHIN_MS, TutorBrowserVoice } from '@/lib/visualise/tutor-browser-voice';
import { FakeSpeechSynthesis } from '../helpers/fake-speech-synthesis';

const LINE = 'Three and four multiply to twelve and add to seven.';
const READING_MS = speakingSeconds(LINE) * 1000;

function setup() {
  const synth = new FakeSpeechSynthesis();
  const voice = new TutorBrowserVoice(new BrowserSpeechPlayer({ synth }));
  const said = vi.fn();
  const speak = (text = LINE) => void voice.speak(text, { locale: 'en-US' }).then(said);
  return { synth, voice, said, speak };
}

/** Lets promises settle and time pass. */
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("the tutor's browser voice", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    new TutorBrowserVoice(new BrowserSpeechPlayer({ synth: new FakeSpeechSynthesis() })).retry();
    vi.useRealTimers();
  });

  it('finishes when the line has been said, not before', async () => {
    const { synth, said, speak } = setup();
    speak();
    await pass(0);
    expect(synth.texts).toEqual([LINE]);
    synth.last.onstart?.();
    await pass(START_WITHIN_MS + 500);
    expect(said).not.toHaveBeenCalled();
    synth.finish();
    await pass(0);
    expect(said).toHaveBeenCalledOnce();
  });

  it('moves on when the voice never starts, and reads later lines in silence', async () => {
    const { synth, said, speak } = setup();
    speak();
    await pass(Math.max(START_WITHIN_MS, READING_MS) + 10);
    expect(said).toHaveBeenCalledOnce();

    speak('The next line.');
    await pass(speakingSeconds('The next line.') * 1000 + 10);
    expect(said).toHaveBeenCalledTimes(2);
    expect(synth.texts).toEqual([LINE]);
  });

  it('moves on when the voice starts but never ends', async () => {
    const { synth, said, speak } = setup();
    speak();
    await pass(0);
    synth.last.onstart?.();
    await pass(60_000);
    expect(said).toHaveBeenCalledOnce();
  });

  it('holds the caption for its reading time when the browser refuses to speak', async () => {
    const { synth, said, speak } = setup();
    speak();
    await pass(0);
    synth.fail('not-allowed');
    await pass(READING_MS - 100);
    expect(said).not.toHaveBeenCalled();
    await pass(200);
    expect(said).toHaveBeenCalledOnce();
  });

  it('gives a stuck voice another chance after retry', async () => {
    const { synth, voice, speak } = setup();
    speak();
    await pass(START_WITHIN_MS + READING_MS);
    voice.retry();
    speak('Try again.');
    await pass(0);
    expect(synth.texts).toEqual([LINE, 'Try again.']);
  });

  it('stops at once', async () => {
    const { voice, said, speak } = setup();
    speak();
    await pass(0);
    voice.stop();
    await pass(0);
    expect(said).toHaveBeenCalledOnce();
  });
});
