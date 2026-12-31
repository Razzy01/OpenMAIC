'use client';

/**
 * A Visualise video over the classroom, opened the way the whiteboard is: the
 * same sheet (a window the learner can move and resize), the same entrance, a
 * title bar with Close. On a phone the slide is too small a place for it, so it
 * covers the whole classroom, upright or sideways. It plays each step's
 * stretch of the video while the teacher says its line, then closes back to
 * the slide the student was on. The lesson's slides are not touched.
 */
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Sparkles, X } from 'lucide-react';

import { FloatingWindow } from '@/components/ui/floating-window';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { useVisualiseOverlay, type OverlayVideo } from '@/lib/visualise/overlay-store';

import { VisualiseFilm } from './visualise-film';

/** After the last step, the panel closes by itself after this long. */
const CLOSE_AFTER_MS = 4000;

const SHELL_CLASS =
  'bg-white/95 dark:bg-gray-800/95 backdrop-blur-2xl rounded-3xl shadow-[0_32px_80px_-20px_rgba(0,0,0,0.25)] border-2 border-[#12B8A1]/40 flex flex-col overflow-hidden ring-4 ring-[#12B8A1]/10';

export function VisualiseOverlay({ mobile = false }: { readonly mobile?: boolean }) {
  const video = useVisualiseOverlay((s) => s.video);
  const run = useVisualiseOverlay((s) => s.run);
  const close = useVisualiseOverlay((s) => s.close);
  // The phone classroom turns itself sideways inside an upright screen, so the
  // video is drawn in the classroom's own root and turns with it.
  const [classroom, setClassroom] = useState<Element | null>(null);
  const findClassroom = useCallback((anchor: HTMLElement | null) => {
    if (anchor) setClassroom(anchor.closest('[data-playback-stage]'));
  }, []);

  if (mobile) {
    const sheet = (
      <AnimatePresence>
        {video ? (
          <motion.div
            key={run}
            data-testid="visualise-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.18 } }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            className="pointer-events-auto absolute inset-0 z-[300] flex flex-col overflow-hidden bg-white pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] dark:bg-gray-900"
          >
            <OverlayBody video={video} onClose={close} mobile />
          </motion.div>
        ) : null}
      </AnimatePresence>
    );
    return (
      <>
        <span ref={findClassroom} hidden />
        {classroom ? createPortal(sheet, classroom) : null}
      </>
    );
  }

  return (
    <AnimatePresence>
      {video ? (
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
  const { t } = useI18n();
  const [ended, setEnded] = useState(false);

  // Done: back to the lesson by itself, unless the student chooses to watch again.
  useEffect(() => {
    if (!ended) return;
    const timer = window.setTimeout(onClose, CLOSE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [ended, onClose]);

  return (
    <>
      {/* Title bar: the whiteboard's, in the video's colour. */}
      <div
        data-window-drag={mobile ? undefined : ''}
        className={cn(
          'flex shrink-0 items-center justify-between border-b border-gray-100 bg-white/50 dark:border-gray-700 dark:bg-gray-800/50',
          mobile
            ? // Sideways the picture needs the height: only Close stays, over its corner.
              'h-12 pr-1 pl-3 [[data-landscape=true]_&]:absolute [[data-landscape=true]_&]:top-2 [[data-landscape=true]_&]:right-2 [[data-landscape=true]_&]:z-10 [[data-landscape=true]_&]:h-auto [[data-landscape=true]_&]:rounded-full [[data-landscape=true]_&]:border-0 [[data-landscape=true]_&]:bg-black/50 [[data-landscape=true]_&]:p-0'
            : 'h-14 cursor-grab px-6 active:cursor-grabbing',
        )}
      >
        <div
          className={cn(
            'flex min-w-0 items-center gap-3',
            mobile && '[[data-landscape=true]_&]:hidden',
          )}
        >
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#12B8A1]/15 text-[#0b8676] dark:text-[#2fd0b8]">
            <Sparkles className="size-4" aria-hidden="true" />
          </div>
          <span className="truncate font-bold tracking-tight text-gray-800 dark:text-gray-200">
            {video.title}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          data-testid="visualise-overlay-close"
          className={cn(
            'rounded-lg p-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-800 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-200',
            mobile &&
              'grid size-11 shrink-0 place-items-center [[data-landscape=true]_&]:rounded-full [[data-landscape=true]_&]:text-white',
          )}
          title={t('visualise.backToLesson')}
          aria-label={t('visualise.backToLesson')}
        >
          <X className="size-5" />
        </button>
      </div>

      <VisualiseFilm
        video={video}
        phone={mobile}
        className="min-h-0 flex-1"
        frameClassName={
          mobile
            ? 'aspect-video w-full shrink-0 [[data-landscape=true]_&]:aspect-auto [[data-landscape=true]_&]:min-h-0 [[data-landscape=true]_&]:flex-1'
            : 'min-h-0 flex-1'
        }
        onEnded={() => setEnded(true)}
        onReplay={() => setEnded(false)}
        endActions={
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#12B8A1] px-4 text-sm font-semibold text-[#022B42] hover:bg-[#12B8A1]/90"
          >
            {t('visualise.backToLesson')}
          </button>
        }
      />
    </>
  );
}
