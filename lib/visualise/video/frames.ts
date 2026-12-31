/**
 * Frames that went (nearly) blank. A scene grows step by step, so at the end
 * of each step it should show at least most of what it showed before. When a
 * frame suddenly shows far less, something meant to be on screen is invisible
 * (hidden the wrong way, hidden and never shown again, or off the canvas).
 * HyperFrames can't know that: a blank frame is a valid frame to it.
 */
import type { Finding } from './findings';
import { PALETTE } from './page';
import type { TimedScript } from './script';

export interface RawImage {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
}

/** Share of the drawing area that is not page background (0..1). */
export function inkShare(image: RawImage): number {
  const { width, height, channels, data } = image;
  const ground = [1, 3, 5].map((i) => parseInt(PALETTE.ground.slice(i, i + 2), 16));
  // Below the header (topic and scene title end around y 170 of 1080).
  const top = Math.floor(height * 0.17);
  let inked = 0;
  let seen = 0;
  for (let y = top; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * channels;
      const diff =
        Math.abs(data[i] - ground[0]) +
        Math.abs(data[i + 1] - ground[1]) +
        Math.abs(data[i + 2] - ground[2]);
      if (diff > 36) inked++;
      seen++;
    }
  }
  return seen ? inked / seen : 0;
}

/** Below this the frame is empty whatever came before. */
const EMPTY = 0.003;
/** A frame showing less than this part of the scene's fullest earlier frame. */
const DROP = 0.35;

/** The times to look at: the end of every step, when its picture is complete. */
export const stepEnds = (timed: TimedScript) =>
  timed.scenes.flatMap((scene) =>
    scene.steps.map((s) => Math.round(Math.max(s.start + 0.2, s.end - 0.4) * 10) / 10),
  );

/** Findings for frames that went blank; `shares[i]` is the ink at `stepEnds(timed)[i]`. */
export function emptyFrameFindings(timed: TimedScript, shares: number[]): Finding[] {
  const times = stepEnds(timed);
  const findings: Finding[] = [];
  let i = 0;
  for (const scene of timed.scenes) {
    let fullest = 0;
    for (const step of scene.steps) {
      const share = shares[i];
      const time = times[i++];
      if (share === undefined) continue;
      const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
      let message = '';
      if (share < EMPTY)
        message = `The frame at the end of step ${step.n} is almost empty (${pct(share)} of the drawing area is drawn).`;
      else if (fullest > 0.02 && share < fullest * DROP) {
        message = `At the end of step ${step.n} the scene shows much less than earlier (${pct(share)} of the drawing area, down from ${pct(fullest)}): parts meant to be on screen are invisible.`;
      }
      if (message)
        findings.push({
          severity: 'error',
          code: 'frame_mostly_empty',
          message,
          time,
          raw: JSON.stringify({ code: 'frame_mostly_empty', time, scene: scene.n }),
        });
      fullest = Math.max(fullest, share);
    }
  }
  return findings;
}
