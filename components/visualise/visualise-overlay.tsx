'use client';

/**
 * A Visualise video over the classroom, opened the way the whiteboard is: the
 * same sheet (a window the learner can move and resize, full-cover on a
 * phone), the same entrance, a title bar with Close. It plays each step's
 * stretch of the video while the teacher says its line, then closes back to
 * the slide the student was on. The lesson's slides are not touched.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Pause, Play, RotateCcw, Sparkles, Volume2, VolumeX, X } from 'lucide-react';

import { FloatingWindow } from '@/components/ui/floating-window';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { VISUALISE_PLAYBACK } from '@/lib/visualise/bridge';
import { useVisualiseOverlay, type OverlayVideo } from '@/lib/visualise/overlay-store';
import { selfContainedVisualisePage } from '@/lib/visualise/self-contained';

import { useTutorVoice } from './use-tutor-voice';

type Status = 'loading' | 'playing' | 'paused' | 'done';

/** After the last step, the panel closes by itself after this long. */
const CLOSE_AFTER_MS = 4000;

const SHELL_CLASS =
  'bg-white/95 dark:bg-gray-800/95 backdrop-blur-2xl rounded-3xl shadow-[0_32px_80px_-20px_rgba(0,0,0,0.25)] border-2 border-[#12B8A1]/40 flex flex-col overflow-hidden ring-4 ring-[#12B8A1]/10';

export function VisualiseOverlay({ mobile = false }: { readonly mobile?: boolean }) {
  const video = useVisualiseOverlay((s) => s.video);
  const run = useVisualiseOverlay((s) => s.run);
  const close = useVisualiseOverlay((s) => s.close);

  return (
    <AnimatePresence>
      {video ? (
        mobile ? (
          <motion.div
            key={run}
            data-testid="visualise-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.18 } }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            className="pointer-events-auto absolute inset-0 z-[125] flex flex-col overflow-hidden bg-white dark:bg-gray-900"
          >
            <OverlayBody video={video} onClose={close} mobile />
          </motion.div>
        ) : (
          <motion.div
            key={run}
            initial={{ opacity: 0, scale: 0.92, y: 30 }}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              transition: { type: 'spring', stiffness: 120, damping: 18, mass: 1.2 },
            }}
            exit={{
              opacity: 0,
              scale: 0.95,
              y: 16,
              transition: { duration: 0.5, ease: [0.4, 0, 0.2, 1] },
            }}
            className="pointer-events-none absolute inset-0 z-[125]"
          >
            <FloatingWindow
              testId="visualise-overlay"
              minWidth={420}
              minHeight={300}
              initial={({ width, height }) => ({
                x: 16,
                y: 16,
                width: width - 32,
                height: height - 32,
              })}
              className={SHELL_CLASS}
            >
              <OverlayBody video={video} onClose={close} />
            </FloatingWindow>
          </motion.div>
        )
      ) : null}
    </AnimatePresence>
  );
}

function OverlayBody({
  video,
  onClose,
  mobile = false,
}: {
  readonly video: OverlayVideo;
  readonly onClose: () => void;
  readonly mobile?: boolean;
}) {
  const { t, locale } = useI18n();
  const voice = useTutorVoice(locale);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [page, setPage] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [index, setIndex] = useState(0);
  const runRef = useRef(0);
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
      if (runRef.current === token) setStatus('done');
    },
    [post, steps, voice],
  );

  // Done: back to the lesson by itself, unless the student chooses to watch again.
  useEffect(() => {
    if (status !== 'done') return;
    const timer = window.setTimeout(onClose, CLOSE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [status, onClose]);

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
    'p-2 rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-800 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-200';

  return (
    <>
      {/* Title bar: the whiteboard's, in the video's colour. */}
      <div
        data-window-drag={mobile ? undefined : ''}
        className={cn(
          'flex shrink-0 items-center justify-between border-b border-gray-100 bg-white/50 dark:border-gray-700 dark:bg-gray-800/50',
          mobile ? 'h-12 pl-3 pr-1' : 'h-14 cursor-grab px-6 active:cursor-grabbing',
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#12B8A1]/15 text-[#0b8676] dark:text-[#2fd0b8]">
            <Sparkles className="size-4" aria-hidden="true" />
          </div>
          <span className="truncate font-bold tracking-tight text-gray-800 dark:text-gray-200">
            {video.title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={voice.toggleMuted}
            className={iconButton}
            title={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
            aria-label={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
          >
            {voice.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          </button>
          <div className="mx-1 h-4 w-px bg-gray-200 dark:bg-gray-700" />
          <button
            type="button"
            onClick={onClose}
            data-testid="visualise-overlay-close"
            className={iconButton}
            title={t('visualise.backToLesson')}
            aria-label={t('visualise.backToLesson')}
          >
            <X className="size-5" />
          </button>
        </div>
      </div>

      {/* The video, letterboxed on the brand navy. */}
      <div className="relative min-h-0 flex-1 bg-[#022B42]">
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
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#022B42]/70 backdrop-blur-[2px]">
            <button
              type="button"
              onClick={() => void playFrom(0)}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#12B8A1] px-4 text-sm font-semibold text-[#022B42] hover:bg-[#12B8A1]/90"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {t('visualise.watchAgain')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-sm text-[#9FB6C2] underline-offset-4 hover:text-white hover:underline"
            >
              {t('visualise.backToLesson')}
            </button>
          </div>
        ) : null}
      </div>

      {/* The teacher's line, and the controls. */}
      <div className="flex shrink-0 items-center gap-3 border-t border-gray-100 bg-white/80 px-4 py-2.5 dark:border-gray-700 dark:bg-gray-800/80">
        <button
          type="button"
          data-testid="visualise-overlay-play"
          disabled={status === 'loading' || status === 'done'}
          onClick={() => (status === 'playing' ? pause() : void playFrom(index))}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#12B8A1] text-[#022B42] transition-opacity hover:opacity-90 disabled:opacity-40"
          aria-label={status === 'playing' ? t('visualise.pause') : t('visualise.play')}
        >
          {status === 'playing' ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" />}
        </button>
        <p
          className="line-clamp-2 min-w-0 flex-1 text-[13.5px] leading-snug text-gray-700 dark:text-gray-200"
          aria-live="polite"
        >
          {caption}
        </p>
        {steps.length > 1 ? (
          <span className="shrink-0 text-xs tabular-nums text-gray-400">
            {t('visualise.stepOf', { current: index + 1, total: steps.length })}
          </span>
        ) : null}
      </div>
    </>
  );
}
