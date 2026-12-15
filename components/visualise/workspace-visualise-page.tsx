'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUp, Loader2, Play, Sparkles, Trash2 } from 'lucide-react';

import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import {
  deleteVisualisation,
  listVisualisations,
  type SavedVisualisation,
} from '@/lib/visualise/library';

import { useVisualiseGenerator } from './use-visualise-generator';
import { formatVisualiseClock } from './visualise-player';
import { VisualiseViewer } from './visualise-viewer';

/** The view id of this page in the workspace rail: `/workspace?view=visualise`. */
export const WORKSPACE_VISUALISE_VIEW = 'visualise';

/**
 * "Visualise" as a page of the workspace, opened from its rail: a topic box
 * dressed as the home composer, the tutor's board under it once a lesson is
 * ready, and the student's saved lessons as cards. It follows My courses for
 * the page itself (title, spacing, buttons) so it reads as part of the app.
 * `?topic=` starts a lesson at once (handed over from elsewhere in the app).
 */
export function WorkspaceVisualisePage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTopic = searchParams.get('topic')?.slice(0, 300) ?? '';
  const [topic, setTopic] = useState(initialTopic);
  const [videos, setVideos] = useState<SavedVisualisation[] | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const boardRef = useRef<HTMLElement>(null);
  const startedRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setVideos(await listVisualisations());
    } catch (error) {
      console.warn('[visualise] could not read My videos', error);
      setVideos([]);
    }
  }, []);

  const onSaved = useCallback(
    (video: SavedVisualisation) => {
      setPlayingId(video.id);
      void refresh();
    },
    [refresh],
  );
  const { phase, video, errorText, generate } = useVisualiseGenerator({ onSaved });
  const loading = phase === 'loading';

  useEffect(() => {
    // Loading My videos from the browser's store on arrival.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  // A topic handed over in the URL starts at once, then leaves the URL so a
  // reload does not generate (and pay for) it again.
  useEffect(() => {
    if (startedRef.current || !initialTopic.trim()) return;
    startedRef.current = true;
    void generate(initialTopic);
    router.replace(`/workspace?view=${WORKSPACE_VISUALISE_VIEW}`);
  }, [initialTopic, generate, router]);

  const playing =
    (video && video.id === playingId ? video : videos?.find((v) => v.id === playingId)) ??
    (phase === 'ready' ? video : null);

  useEffect(() => {
    if (playing) boardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [playing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(id: string) {
    await deleteVisualisation(id).catch((error) =>
      console.warn('[visualise] delete failed', error),
    );
    if (playingId === id) setPlayingId(null);
    void refresh();
  }

  function submit() {
    if (!topic.trim() || loading) return;
    void generate(topic);
  }

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

  return (
    <div
      data-testid="workspace-visualise-page"
      className="mx-auto w-full max-w-[1120px] px-4 pb-16 pt-4 sm:px-6 md:pt-10 lg:px-10"
    >
      <header className="flex flex-col gap-1.5">
        <h1 className="ws-page-title">{t('visualise.homeTitle')}</h1>
        <p className="max-w-[640px] text-[14px] leading-relaxed text-[color:var(--ws-ink-mute)]">
          {t('visualise.description')}
        </p>
      </header>

      {/* The topic box: the home composer's card, so asking here feels like
          asking anywhere else in the app. Enter sends, Shift+Enter breaks. */}
      <form
        className="ws-composer mt-6 flex flex-col gap-2 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="sr-only" htmlFor="workspace-visualise-topic">
          {t('visualise.topicLabel')}
        </label>
        <textarea
          id="workspace-visualise-topic"
          data-testid="workspace-visualise-topic"
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={t('visualise.topicPlaceholder')}
          maxLength={300}
          rows={2}
          disabled={loading}
          className="min-h-[52px] w-full resize-none bg-transparent px-1.5 py-1 text-[15px] leading-relaxed text-[color:var(--ws-ink)] outline-none placeholder:text-[color:var(--ws-ink-mute)] disabled:opacity-60"
        />
        <div className="flex items-center justify-between gap-3">
          <span
            className="min-w-0 truncate px-1.5 text-[12.5px] text-[color:var(--ws-ink-mute)]"
            aria-live="polite"
          >
            {loading ? t('visualise.generating') : t('visualise.generatingHint')}
          </span>
          <button
            type="submit"
            data-testid="workspace-visualise-generate"
            disabled={!topic.trim() || loading}
            className="ws-page-btn ws-page-btn-primary shrink-0"
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowUp className="size-4" aria-hidden="true" />
            )}
            {t('visualise.generate')}
          </button>
        </div>
      </form>
      {phase === 'error' ? (
        <p role="alert" className="mt-3 px-1 text-sm text-red-600 dark:text-red-400">
          {errorText}
        </p>
      ) : null}

      {playing ? (
        <section ref={boardRef} className="mt-8 flex scroll-mt-6 flex-col gap-3">
          <h2 className="ws-section-title">{playing.title}</h2>
          <VisualiseViewer key={playing.id + playing.createdAt} video={playing} />
        </section>
      ) : null}

      <section className="mt-10 flex flex-col gap-3" data-testid="visualise-my-videos">
        <h2 className="ws-section-title">{t('visualise.myVideos')}</h2>
        {videos === null ? (
          <Loader2
            className="size-4 animate-spin text-[color:var(--ws-ink-mute)]"
            aria-hidden="true"
          />
        ) : videos.length === 0 ? (
          <p className="text-[13.5px] text-[color:var(--ws-ink-mute)]">{t('visualise.noVideos')}</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {videos.map((v) => (
              <li
                key={v.id}
                className={cn(
                  'group flex flex-col overflow-hidden rounded-[14px] border bg-white transition-[border-color,box-shadow] dark:bg-white/5',
                  v.id === playing?.id
                    ? 'border-[color:var(--ws-accent-thread)] shadow-[0_0_0_3px_var(--ws-accent-wash)]'
                    : 'border-[color:var(--ws-line)] hover:border-[rgba(14,162,142,0.3)]',
                )}
              >
                <button
                  type="button"
                  onClick={() => setPlayingId(v.id)}
                  className="flex flex-col text-left"
                >
                  <span className="relative flex aspect-video items-center justify-center bg-[#022b42] text-white">
                    <Sparkles
                      className="absolute left-3 top-3 size-4 text-[#12B8A1]"
                      aria-hidden="true"
                    />
                    <span className="flex size-11 items-center justify-center rounded-full bg-white/10 transition-colors group-hover:bg-[#12B8A1]">
                      <Play className="ml-0.5 size-5" aria-hidden="true" />
                    </span>
                  </span>
                  <span className="flex flex-col gap-1 px-3.5 pb-1 pt-3">
                    <span className="line-clamp-2 text-[14px] font-semibold text-[color:var(--ws-ink)]">
                      {v.title}
                    </span>
                    <span className="text-[12.5px] text-[color:var(--ws-ink-mute)]">
                      {dateFormat.format(v.createdAt)} · {formatVisualiseClock(v.durationSec)} ·{' '}
                      {t('visualise.stepCount', { count: v.steps.length })}
                    </span>
                  </span>
                </button>
                <div className="flex justify-end px-2 pb-2">
                  <button
                    type="button"
                    aria-label={`${t('visualise.delete')}: ${v.title}`}
                    onClick={() => void remove(v.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-[color:var(--ws-ink-mute)] transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    {t('visualise.delete')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
