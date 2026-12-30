/**
 * The browser's own voice for the Visualise tutor, one line at a time.
 *
 * `speak` always finishes: when the browser cannot say a line, or says it is
 * speaking but never ends, the line is held for as long as reading it takes,
 * so a video or a board lesson moves on with its caption instead of freezing.
 */
import { BrowserSpeechPlayer } from '@/lib/audio/browser-speech-player';
import { speakingSeconds } from './lesson';

/** A line that has not started by now will not start (network voices take a moment). */
export const START_WITHIN_MS = 6000;

/** The player goes on by itself after these: another speaker cut in. */
const INTERRUPTED = new Set(['interrupted', 'canceled']);

/**
 * This browser's voice got stuck: later lines are read in silence rather than
 * waiting for it each time. Shared by every player on the page; `retry` clears it.
 */
let stuck = false;

type SpeechPlayer = Pick<BrowserSpeechPlayer, 'play' | 'stop' | 'onStart' | 'onEnded' | 'onError'>;

export class TutorBrowserVoice {
  private finish: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly player: SpeechPlayer = new BrowserSpeechPlayer()) {}

  /** Resolves when the line has been said, read in silence, or stopped. */
  speak(text: string, options: { locale: string; voice?: string }): Promise<void> {
    this.stop();
    return new Promise((resolve) => {
      const finish = () => {
        if (this.finish !== finish) return;
        this.finish = null;
        this.clearTimer();
        resolve();
      };
      this.finish = finish;

      const since = Date.now();
      const readInSilence = () => {
        if (this.finish !== finish) return;
        this.player.stop();
        this.clearTimer();
        const left = speakingSeconds(text) * 1000 - (Date.now() - since);
        this.timer = setTimeout(finish, Math.max(0, left));
      };
      if (stuck) {
        readInSilence();
        return;
      }

      let started = false;
      this.player.onStart(() => {
        if (this.finish !== finish || started) return;
        started = true;
        this.clearTimer();
      });
      this.player.onEnded(finish);
      this.player.onError(({ code }) => {
        if (this.finish !== finish || INTERRUPTED.has(code)) return;
        if (code === 'stalled') stuck = true;
        readInSilence();
      });
      this.player
        .play(text, { locale: options.locale, voice: options.voice, rate: 0.95 })
        .then((accepted) => {
          if (this.finish !== finish) return;
          if (!accepted) {
            readInSilence();
          } else if (!started && this.timer === null) {
            this.timer = setTimeout(() => {
              stuck = true;
              readInSilence();
            }, START_WITHIN_MS);
          }
        }, readInSilence);
    });
  }

  /** Cut the line short; its `speak` resolves. */
  stop(): void {
    this.player.stop();
    this.finish?.();
  }

  /** Give a voice that got stuck another chance (the student turned the sound back on). */
  retry(): void {
    stuck = false;
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
