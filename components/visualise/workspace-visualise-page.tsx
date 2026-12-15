'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowUp,
  Clapperboard,
  GraduationCap,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';

import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import {
  deleteVisualisation,
  listVisualisations,
  type SavedVisualisation,
} from '@/lib/visualise/library';

import { useVisualiseFilms } from './use-visualise-films';
import { useVisualiseGenerator } from './use-visualise-generator';
import { VisualiseFilm } from './visualise-film';
import { formatVisualiseClock } from './visualise-player';
import { VisualiseViewer } from './visualise-viewer';

/** The view id of this page in the workspace rail: `/workspace?view=visualise`. */
export const WORKSPACE_VISUALISE_VIEW = 'visualise';

/**
 * "Visualise" as a page of the workspace, opened from its rail, for a student
 * who wants to see something explained away from any classroom: a topic box
 * dressed as the home composer makes an animated explainer (the classroom's
 * HyperFrames video, made in the background), and once it has played the
 * student can work through it with the tutor on the board. Where videos are
 * not switched on, the topic goes straight to the tutor.
 * `?topic=` starts at once (handed over from elsewhere in the app).
 */
export function WorkspaceVisualisePage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTopic = searchParams.get('topic')?.slice(0, 300) ?? '';
  const [topic, setTopic] = useState(initialTopic);
  const [videos, setVideos] = useState<SavedVisualisation[] | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  /** A video just made, shown even when the browser could not keep it. */
  const [freshFilm, setFreshFilm] = useState<SavedVisualisation | null>(null);
  const [filmError, setFilmError] = useState('');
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

  const onFilmSaved = useCallback(
    (film: SavedVisualisation) => {
      setFreshFilm(film);
      setPlayingId(film.id);
      void refresh();
    },
    [refresh],
  );
  const onFilmFailed = useCallback(
    (failedTopic: string) => setFilmError(t('visualise.videoFailed', { topic: failedTopic })),
    [t],
  );
  const films = useVisualiseFilms({ locale, onSaved: onFilmSaved, onFailed: onFilmFailed });
  const startFilm = films.start;

  /** A video when videos are on here, else (or when the server says so) the tutor. */
  const ask = useCallback(
    async (wanted: string) => {
      setFilmError('');
      const result = await startFilm(wanted);
      if (result === 'started') {
        setTopic('');
        return;
      }
      if (result === 'unavailable') return void generate(wanted);
      setFilmError(result === 'busy' ? t('visualise.videoBusy') : t('visualise.failed'));
    },
    [generate, startFilm, t],
  );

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
    // A one-off start from the link, not state kept in step with it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void ask(initialTopic);
    router.replace(`/workspace?view=${WORKSPACE_VISUALISE_VIEW}`);
  }, [initialTopic, ask, router]);

  const playing =
    (video && video.id === playingId
      ? video
      : freshFilm && freshFilm.id === playingId
        ? freshFilm
        : videos?.find((v) => v.id === playingId)) ?? (phase === 'ready' ? video : null);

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
    void ask(topic);
  }

  /** After a video: the same topic, worked through on the board. */
  function practise(film: SavedVisualisation) {
    setFilmError('');
    void generate(film.topic);
  }

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

  return (
    <div
      data-testid="workspace-visualise-page"
      className="mx-auto w-full max-w-[980px] px-5 pb-24 sm:px-8 lg:px-10"
    >
      {/* The first screen is the home page's: the same centred column, the
          same optical centring (`.ws-home-first`), the same two-beat entrance
          and the same composer, so asking for a lesson here feels exactly
          like asking for a classroom there. */}
      <section className="ws-home-first relative mx-auto w-full max-w-[760px]">
        <header className="ws-enter ws-d1 flex flex-col items-center text-center">
          <h1 className="ws-page-title">{t('visualise.homeTitle')}</h1>
          <p className="ws-tagline mt-3.5 max-w-[560px]">{t('visualise.pageDescription')}</p>
        </header>

        <div className="ws-home-composer ws-enter ws-d2 mt-11">
          <form
            className="ws-composer relative"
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
              readOnly={loading}
              autoFocus={!initialTopic}
              className="block max-h-[260px] w-full resize-none bg-transparent px-5 pb-2 pt-[18px] text-[14px] leading-relaxed text-[color:var(--ws-ink)] outline-none placeholder:text-[color:color-mix(in_srgb,var(--ws-ink-mute)_75%,transparent)]"
            />
            <div className="flex items-center gap-1 px-4 pb-3.5">
              <span
                className="min-w-0 flex-1 truncate px-1 text-[12.5px] text-[color:var(--ws-ink-mute)]"
                aria-live="polite"
              >
                {loading
                  ? t('visualise.generating')
                  : films.enabled === false
                    ? t('visualise.generatingHint')
                    : t('visualise.videoHint')}
              </span>
              {/* The home composer's send button, glyph for glyph. */}
              <button
                type="submit"
                data-testid="workspace-visualise-generate"
                aria-label={t('visualise.generate')}
                title={t('visualise.generate')}
                disabled={!topic.trim() || loading}
                className={cn(
                  'inline-flex size-8 shrink-0 items-center justify-center rounded-lg transition-all duration-200',
                  topic.trim() && !loading
                    ? 'bg-violet-600 text-white shadow-sm shadow-violet-600/25 hover:opacity-90'
                    : 'bg-muted text-muted-foreground/40',
                )}
              >
                {loading ? (
                  <Loader2 className="size-[17px] animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowUp className="size-[17px]" aria-hidden="true" />
                )}
              </button>
            </div>
          </form>
          {phase === 'error' || filmError ? (
            <p role="alert" className="mt-3 px-1 text-sm text-red-600 dark:text-red-400">
              {filmError || errorText}
            </p>
          ) : null}
          {/* Videos being made: they keep going if the student leaves. */}
          {films.making.length > 0 ? (
            <ul className="mt-4 flex flex-col gap-2" data-testid="visualise-making">
              {films.making.map((job) => (
                <li
                  key={job.id}
                  className="flex items-center gap-3 rounded-[14px] border border-[color:var(--ws-line)] bg-white/60 px-4 py-3 dark:bg-white/[0.04]"
                >
                  <Loader2
                    className="size-4 shrink-0 animate-spin text-[#12B8A1]"
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[14px] font-medium text-[color:var(--ws-ink)]">
                      {job.topic}
                    </span>
                    <span className="text-[12.5px] text-[color:var(--ws-ink-mute)]">
                      {t('visualise.videoMaking')}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      {playing ? (
        <section ref={boardRef} className="flex scroll-mt-6 flex-col gap-3">
          <h2 className="ws-section-title">{playing.title}</h2>
          {playing.film ? (
            <VisualiseFilm
              key={playing.id + playing.createdAt}
              video={{ title: playing.title, html: playing.film.html, steps: playing.film.steps }}
              className="overflow-hidden rounded-[14px] border border-[color:var(--ws-line)]"
              frameClassName="aspect-video"
              endActions={(replay) => (
                <>
                  <button
                    type="button"
                    data-testid="visualise-practise"
                    onClick={() => practise(playing)}
                    disabled={loading}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#12B8A1] px-4 text-sm font-semibold text-[#022B42] hover:bg-[#12B8A1]/90 disabled:opacity-60"
                  >
                    {loading ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <GraduationCap className="size-4" aria-hidden="true" />
                    )}
                    {loading ? t('visualise.generating') : t('visualise.tryWithTutor')}
                  </button>
                  <button
                    type="button"
                    onClick={replay}
                    className="inline-flex items-center gap-1.5 text-sm text-[#9FB6C2] underline-offset-4 hover:text-white hover:underline"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    {t('visualise.watchAgain')}
                  </button>
                </>
              )}
            />
          ) : (
            <VisualiseViewer key={playing.id + playing.createdAt} video={playing} />
          )}
        </section>
      ) : null}

      <section
        className={cn('flex flex-col gap-3', playing && 'mt-10')}
        data-testid="visualise-my-videos"
      >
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
                    <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#9FB6C2]">
                      {v.film ? (
                        <Clapperboard className="size-4 text-[#12B8A1]" aria-hidden="true" />
                      ) : (
                        <Sparkles className="size-4 text-[#12B8A1]" aria-hidden="true" />
                      )}
                      {v.film ? t('visualise.kindVideo') : t('visualise.kindLesson')}
                    </span>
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
