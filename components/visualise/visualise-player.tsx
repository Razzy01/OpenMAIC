'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { VISUALISE_BRIDGE_SOURCE } from '@/lib/visualise/bridge';
import { selfContainedVisualisePage } from '@/lib/visualise/self-contained';

export interface PlayableVisualisation {
  html: string;
  durationSec: number;
  steps: { heading: string; start: number; duration: number }[];
  title: string;
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Plays a compiled visualisation in a sandboxed iframe (scripts only, no
 * same-origin) and drives it over the postMessage bridge. Remount it (key) to
 * play another video.
 */
export function VisualisePlayer({
  video,
  autoPlay = true,
}: {
  video: PlayableVisualisation;
  autoPlay?: boolean;
}) {
  const { t } = useI18n();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  // The page with its libraries written into it, so the sandboxed frame loads nothing.
  const [page, setPage] = useState<{ from: string; html: string } | null>(null);
  useEffect(() => {
    let live = true;
    void selfContainedVisualisePage(video.html).then((html) => {
      if (live) setPage({ from: video.html, html });
    });
    return () => {
      live = false;
    };
  }, [video.html]);
  const frameHtml = page?.from === video.html ? page.html : null;

  const send = useCallback((cmd: 'play' | 'pause' | 'seek', at?: number) => {
    frameRef.current?.contentWindow?.postMessage(
      { source: VISUALISE_BRIDGE_SOURCE, cmd, t: at },
      '*',
    );
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { source?: string; type?: string; t?: number; playing?: boolean };
      if (!data || data.source !== VISUALISE_BRIDGE_SOURCE) return;
      if (data.type === 'ready' && autoPlay) send('play');
      if (typeof data.t === 'number') setTime(data.t);
      setPlaying(Boolean(data.playing));
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [send, autoPlay]);

  const duration = video.durationSec;
  const currentStep = video.steps.findIndex((s) => time >= s.start && time < s.start + s.duration);

  return (
    <div className="flex flex-col gap-3" data-testid="visualise-player">
      <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-[#022b42]">
        {frameHtml !== null ? (
          <iframe
            ref={frameRef}
            title={video.title}
            srcDoc={frameHtml}
            sandbox="allow-scripts"
            className="absolute inset-0 size-full border-0"
          />
        ) : null}
      </div>

      <div className="flex items-center gap-3">
        <Button
          type="button"
          size="icon"
          variant="secondary"
          aria-label={playing ? t('visualise.pause') : t('visualise.play')}
          onClick={() => send(playing ? 'pause' : 'play')}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t('visualise.replay')}
          onClick={() => {
            send('seek', 0);
            send('play');
          }}
        >
          <RotateCcw className="size-4" />
        </Button>
        <input
          type="range"
          min={0}
          max={duration}
          step={0.1}
          value={Math.min(time, duration)}
          onChange={(event) => send('seek', Number(event.target.value))}
          className="flex-1 accent-teal-600"
          aria-label={t('visualise.title')}
        />
        <span className="text-muted-foreground w-20 text-right text-xs tabular-nums">
          {clock(time)} / {clock(duration)}
        </span>
      </div>

      <ol className="flex flex-wrap gap-2">
        {video.steps.map((step, i) => (
          <li key={`${i}-${step.start}`}>
            <button
              type="button"
              onClick={() => {
                send('seek', step.start);
                send('play');
              }}
              className={cn(
                'rounded-full border px-3 py-1 text-xs transition-colors',
                i === currentStep
                  ? 'border-teal-600 bg-teal-600 text-white'
                  : 'border-border hover:border-teal-500',
              )}
            >
              {i + 1}. {step.heading}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

export { clock as formatVisualiseClock };
