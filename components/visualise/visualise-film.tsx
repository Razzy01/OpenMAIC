'use client';

/**
 * A Visualise video as it is watched: the animated page in a sandboxed frame,
 * played one spoken step at a time with the teacher's voice, the line said
 * under it, and Play/Pause and mute. Used over the classroom
 * (`visualise-overlay`) and on the Visualise page alike.
 *
 * When the last step has been said, the host's `endActions` (go back,
 * practise...) are drawn over the last frame, with Watch again under them.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';

import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { VISUALISE_PLAYBACK } from '@/lib/visualise/bridge';
import type { OverlayVideo } from '@/lib/visualise/overlay-store';
import { selfContainedVisualisePage } from '@/lib/visualise/self-contained';

import { useTutorVoice } from './use-tutor-voice';

export type FilmStatus = 'loading' | 'playing' | 'paused' | 'done';

export function VisualiseFilm({
  video,
  endActions,
  onEnded,
  onReplay,
  className,
  frameClassName,
  phone = false,
}: {
  readonly video: OverlayVideo;
  /** The host's choices, drawn over the last frame when the video has ended. */
  readonly endActions?: ReactNode;
  readonly onEnded?: () => void;
  /** Watch again was chosen. */
  readonly onReplay?: () => void;
  readonly className?: string;
  /** The video area's size: `flex-1` in a window, `aspect-video` on a page. */
  readonly frameClassName?: string;
  /** Upright on a phone, the whole line is written large under the video, with the controls below. */
  readonly phone?: boolean;
}) {
  const { t, locale } = useI18n();
  const voice = useTutorVoice(locale);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [page, setPage] = useState<string | null>(null);
  const [status, setStatus] = useState<FilmStatus>('loading');
  const [index, setIndex] = useState(0);
  const runRef = useRef(0);
  const onEndedRef = useRef(onEnded);
  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);
  const steps = video.steps;

  // The page with its libraries written in: the sandboxed frame loads nothing.
  useEffect(() => {
    let live = true;
    void selfContainedVisualisePage(video.html).then((html) => {
      if (live) setPage(html);
    });
    return () => {
      live = false;
    };
  }, [video.html]);

  const post = useCallback((message: unknown) => {
    frameRef.current?.contentWindow?.postMessage(message, '*');
  }, []);

  /** Play from step `from` to the end, one step at a time, voice and drawing together. */
  const playFrom = useCallback(
    async (from: number) => {
      const token = ++runRef.current;
      post({ type: VISUALISE_PLAYBACK, mode: 'playing' });
      setStatus('playing');
      for (let i = from; i < steps.length; i++) {
        if (runRef.current !== token) return;
        const step = steps[i];
        setIndex(i);
        voice.prefetch(steps[i + 1]?.say);
        const stretch =
          step.start !== undefined && step.end !== undefined ? step.end - step.start : 0;
        if (stretch > 0) {
          post({
            type: 'SET_WIDGET_STATE',
            state: { visualise: { start: step.start, end: step.end } },
          });
        }
        await Promise.all([
          voice.speak(step.say),
          new Promise((resolve) => setTimeout(resolve, Math.max(stretch, 0.4) * 1000)),
        ]);
      }
      if (runRef.current !== token) return;
      setStatus('done');
      onEndedRef.current?.();
    },
    [post, steps, voice],
  );

  // Leaving stops the voice and any step still running.
  useEffect(
    () => () => {
      runRef.current += 1;
    },
    [],
  );

  const pause = () => {
    runRef.current += 1;
    voice.stop();
    post({ type: VISUALISE_PLAYBACK, mode: 'paused' });
    setStatus('paused');
  };

  const caption = steps[index]?.say ?? '';
  const iconButton =
    'grid size-9 shrink-0 place-items-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-800 dark:text-gray-500 dark:hover:bg-white/10 dark:hover:text-gray-200';

  return (
    <div className={cn('flex flex-col', className)} data-testid="visualise-film">
      {/* The video, letterboxed on the brand navy. */}
      <div className={cn('relative bg-[#022B42]', frameClassName)}>
        {page ? (
          <iframe
            ref={frameRef}
            title={video.title}
            srcDoc={page}
            sandbox="allow-scripts"
            onLoad={() => void playFrom(0)}
            className="absolute inset-0 size-full border-0"
          />
        ) : null}
        {status === 'done' ? (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#022B42]/70 px-4 backdrop-blur-[2px]"
            data-testid="visualise-film-end"
          >
            {endActions}
            <button
              type="button"
              data-testid="visualise-film-replay"
              onClick={() => {
                onReplay?.();
                void playFrom(0);
              }}
              className="inline-flex items-center gap-1.5 text-sm text-[#9FB6C2] underline-offset-4 hover:text-white hover:underline"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {t('visualise.watchAgain')}
            </button>
          </div>
        ) : null}
      </div>

      {/* The teacher's line, and the controls. */}
      <div
        className={cn(
          'flex shrink-0 items-center gap-3 border-t border-gray-100 bg-white/80 px-4 py-2.5 dark:border-white/10 dark:bg-white/[0.04]',
          phone &&
            'flex-wrap justify-between gap-y-4 pt-4 [[data-landscape=true]_&]:flex-nowrap [[data-landscape=true]_&]:py-1.5',
        )}
      >
        <button
          type="button"
          data-testid="visualise-film-play"
          disabled={status === 'loading' || status === 'done'}
          onClick={() => (status === 'playing' ? pause() : void playFrom(index))}
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-full bg-[#12B8A1] text-[#022B42] transition-opacity hover:opacity-90 disabled:opacity-40',
            phone && 'size-11',
          )}
          aria-label={status === 'playing' ? t('visualise.pause') : t('visualise.play')}
        >
          {status === 'playing' ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" />}
        </button>
        <p
          className={cn(
            'min-w-0 text-gray-700 dark:text-gray-200',
            phone
              ? // Room for the longest line, so the controls stay put between steps.
                'order-first min-h-32 basis-full text-[17px] leading-relaxed [[data-landscape=true]_&]:order-none [[data-landscape=true]_&]:line-clamp-2 [[data-landscape=true]_&]:min-h-0 [[data-landscape=true]_&]:flex-1 [[data-landscape=true]_&]:basis-0 [[data-landscape=true]_&]:text-[13.5px] [[data-landscape=true]_&]:leading-snug'
              : 'line-clamp-2 flex-1 text-[13.5px] leading-snug',
          )}
          aria-live="polite"
          data-testid="visualise-film-caption"
        >
          {caption}
        </p>
        {steps.length > 1 ? (
          <span className="shrink-0 text-xs tabular-nums text-gray-400">
            {t('visualise.stepOf', { current: index + 1, total: steps.length })}
          </span>
        ) : null}
        <button
          type="button"
          onClick={voice.toggleMuted}
          className={cn(iconButton, phone && 'size-11')}
          title={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
          aria-label={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
        >
          {voice.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </button>
      </div>
    </div>
  );
}
