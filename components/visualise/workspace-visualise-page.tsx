'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowUp,
  CircleAlert,
  Clapperboard,
  GraduationCap,
  Loader2,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react';

import { wbStyles } from '@/components/workbench/chat/chat-styles';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { CHAT_WIDTH_DEFAULT } from '@/lib/workbench/workspace-panes';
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

/** One thing asked on this visit, as the conversation shows it. */
interface Ask {
  key: string;
  topic: string;
  kind: 'video' | 'lesson';
  status: 'making' | 'ready' | 'failed';
  /** The video job answering it, for a video. */
  jobId?: string;
  /** The saved item that answered it. */
  savedId?: string;
  error?: string;
}

/**
 * "Visualise" as a page of the workspace, opened from its rail, for a student
 * who wants to see something explained away from any classroom. It is laid out
 * like a classroom session: the conversation on the left (what was asked, what
 * is being made, the student's videos, and the composer at its foot) and the
 * video on the right, in the same panes, headers and widths.
 *
 * A topic makes an animated explainer (the classroom's HyperFrames video, made
 * in the background); once it has played, the student can work through it
 * with the tutor on the board. Where videos are not switched on, the topic goes
 * straight to the tutor. `?topic=` starts at once.
 */
export function WorkspaceVisualisePage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTopic = searchParams.get('topic')?.slice(0, 300) ?? '';
  const [topic, setTopic] = useState(initialTopic);
  const [videos, setVideos] = useState<SavedVisualisation[] | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  /** An item just made, shown even when the browser could not keep it. */
  const [fresh, setFresh] = useState<SavedVisualisation | null>(null);
  const [asks, setAsks] = useState<Ask[]>([]);
  const startedRef = useRef(false);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const refresh = useCallback(async () => {
    try {
      setVideos(await listVisualisations());
    } catch (error) {
      console.warn('[visualise] could not read My videos', error);
      setVideos([]);
    }
  }, []);

  const updateAsk = useCallback((match: (ask: Ask) => boolean, change: Partial<Ask>) => {
    setAsks((current) => {
      const index = current.findLastIndex(match);
      if (index === -1) return current;
      const next = [...current];
      next[index] = { ...next[index], ...change };
      return next;
    });
  }, []);

  const show = useCallback(
    (item: SavedVisualisation) => {
      setFresh(item);
      setPlayingId(item.id);
      void refresh();
    },
    [refresh],
  );

  // The tutor's board lessons.
  const onLessonSaved = useCallback(
    (lesson: SavedVisualisation) => {
      updateAsk((ask) => ask.kind === 'lesson' && ask.status === 'making', {
        status: 'ready',
        savedId: lesson.id,
      });
      show(lesson);
    },
    [show, updateAsk],
  );
  const { phase, errorText, generate } = useVisualiseGenerator({ onSaved: onLessonSaved });
  const lessonLoading = phase === 'loading';
  useEffect(() => {
    if (phase !== 'error') return;
    // A failed lesson closes its line in the conversation.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    updateAsk((ask) => ask.kind === 'lesson' && ask.status === 'making', {
      status: 'failed',
      error: errorText,
    });
  }, [phase, errorText, updateAsk]);

  // The animated explainers.
  const onFilmSaved = useCallback(
    (film: SavedVisualisation, jobId: string) => {
      updateAsk((ask) => ask.jobId === jobId, { status: 'ready', savedId: film.id });
      show(film);
    },
    [show, updateAsk],
  );
  const onFilmFailed = useCallback(
    (failedTopic: string, jobId: string) => {
      const error = t('visualise.videoFailed', { topic: failedTopic });
      setAsks((current) =>
        current.some((ask) => ask.jobId === jobId)
          ? current.map((ask) => (ask.jobId === jobId ? { ...ask, status: 'failed', error } : ask))
          : [
              ...current,
              { key: jobId, topic: failedTopic, kind: 'video', status: 'failed', error },
            ],
      );
    },
    [t],
  );
  const films = useVisualiseFilms({ locale, onSaved: onFilmSaved, onFailed: onFilmFailed });
  const startFilm = films.start;

  const askTutor = useCallback(
    (wanted: string) => {
      setAsks((current) => [
        ...current,
        { key: `lesson-${Date.now()}`, topic: wanted, kind: 'lesson', status: 'making' },
      ]);
      void generate(wanted);
    },
    [generate],
  );

  /** A video when videos are on here, else (or when the server says so) the tutor. */
  const ask = useCallback(
    async (wanted: string) => {
      const key = `video-${Date.now()}`;
      setAsks((current) => [...current, { key, topic: wanted, kind: 'video', status: 'making' }]);
      const started = await startFilm(wanted);
      if (started.result === 'started') {
        updateAsk((one) => one.key === key, { jobId: started.jobId });
        return;
      }
      if (started.result === 'unavailable') {
        setAsks((current) => current.filter((one) => one.key !== key));
        askTutor(wanted);
        return;
      }
      updateAsk((one) => one.key === key, {
        status: 'failed',
        error:
          started.result === 'busy'
            ? t('visualise.videoBusy')
            : started.result === 'no-credits'
              ? t('credits.notEnough')
              : t('visualise.failed'),
      });
    },
    [askTutor, startFilm, t, updateAsk],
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
    setTopic('');
    void ask(initialTopic);
    router.replace(`/workspace?view=${WORKSPACE_VISUALISE_VIEW}`);
  }, [initialTopic, ask, router]);

  // The conversation follows its newest line.
  useEffect(() => {
    if (asks.length > 0) threadEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [asks]);

  const playing =
    (fresh && fresh.id === playingId ? fresh : videos?.find((v) => v.id === playingId)) ?? null;
  const makingVideo = asks.some((a) => a.kind === 'video' && a.status === 'making');

  async function remove(id: string) {
    await deleteVisualisation(id).catch((error) =>
      console.warn('[visualise] delete failed', error),
    );
    if (playingId === id) setPlayingId(null);
    void refresh();
  }

  function submit() {
    const wanted = topic.trim();
    if (!wanted) return;
    setTopic('');
    if (films.enabled === false) askTutor(wanted);
    else void ask(wanted);
  }

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

  return (
    <div
      data-testid="workspace-visualise-page"
      className="flex min-h-0 flex-1 flex-col md:h-full md:flex-row"
    >
      {/* ── The conversation pane: the classroom session's left column. ── */}
      <section
        aria-label={t('visualise.navLabel')}
        className="wbchat ws-pane order-2 flex min-h-[60vh] w-full shrink-0 flex-col md:order-1 md:h-full md:min-h-0 md:w-[var(--visualise-chat-w)]"
        style={{ ['--visualise-chat-w' as string]: `${CHAT_WIDTH_DEFAULT}px` }}
      >
        <header className="ws-pane-head flex shrink-0 items-center gap-2 px-3">
          <Sparkles className="size-3.5 shrink-0 text-[#12B8A1]" aria-hidden="true" />
          <p className="ws-pane-title min-w-0 flex-1 truncate">{t('visualise.homeTitle')}</p>
          <span className="ws-pane-eyebrow shrink-0">{t('visualise.navLabel')}</span>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4" data-testid="visualise-thread">
          {asks.length === 0 ? (
            <p className="pb-4 text-[13px] leading-relaxed text-[color:var(--ws-ink-mute)]">
              {t('visualise.pageDescription')}
            </p>
          ) : null}

          {/* The student's videos and lessons, newest first. */}
          <section className="flex flex-col gap-1 pb-4" data-testid="visualise-my-videos">
            <h2 className="ws-pane-eyebrow px-1 pb-1">{t('visualise.myVideos')}</h2>
            {videos === null ? (
              <Loader2
                className="m-1 size-4 animate-spin text-[color:var(--ws-ink-mute)]"
                aria-hidden="true"
              />
            ) : videos.length === 0 ? (
              <p className="px-1 text-[12.5px] text-[color:var(--ws-ink-mute)]">
                {t('visualise.noVideos')}
              </p>
            ) : (
              <ul className="flex flex-col gap-0.5">
                {videos.map((v) => (
                  <li key={v.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => setPlayingId(v.id)}
                      aria-current={v.id === playingId ? 'true' : undefined}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-[10px] px-1.5 py-1.5 pr-9 text-left transition-colors',
                        v.id === playingId
                          ? 'bg-[var(--ws-accent-wash)]'
                          : 'hover:bg-[var(--ws-tint,rgba(0,0,0,0.04))]',
                      )}
                    >
                      <span className="grid h-9 w-14 shrink-0 place-items-center rounded-md bg-[#022b42] text-[#12B8A1]">
                        {v.film ? (
                          <Clapperboard className="size-4" aria-hidden="true" />
                        ) : (
                          <GraduationCap className="size-4" aria-hidden="true" />
                        )}
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-[13px] font-medium text-[color:var(--ws-ink)]">
                          {v.title}
                        </span>
                        <span className="truncate text-[11.5px] text-[color:var(--ws-ink-mute)]">
                          {v.film ? t('visualise.kindVideo') : t('visualise.kindLesson')} ·{' '}
                          {formatVisualiseClock(v.durationSec)} · {dateFormat.format(v.createdAt)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`${t('visualise.delete')}: ${v.title}`}
                      title={t('visualise.delete')}
                      onClick={() => void remove(v.id)}
                      className="absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-[color:var(--ws-ink-mute)] opacity-0 transition hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-red-500/10"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* This visit's conversation: what was asked, and what came back. */}
          <ol className={wbStyles.timeline.root}>
            {asks.map((item) => (
              <li key={item.key} className="flex flex-col gap-2">
                <div className={wbStyles.userBubble.row}>
                  <p className={wbStyles.userBubble.bubble}>{item.topic}</p>
                </div>
                <AskReply
                  item={item}
                  onOpen={(id) => setPlayingId(id)}
                  makingText={
                    item.kind === 'video' ? t('visualise.videoMaking') : t('visualise.generating')
                  }
                />
              </li>
            ))}
          </ol>
          <div ref={threadEndRef} className="h-4" />
        </div>

        {/* The composer, at the foot of the conversation as in a session. */}
        <form
          className="sticky bottom-0 shrink-0 bg-[var(--ws-surface)] px-4 pb-4 pt-2 md:static md:bg-transparent"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className={wbStyles.composer.inputBox}>
            <label className="sr-only" htmlFor="workspace-visualise-topic">
              {t('visualise.topicLabel')}
            </label>
            <textarea
              ref={inputRef}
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
              autoFocus={!initialTopic}
              className={cn(
                wbStyles.composer.input,
                'resize-none outline-none placeholder:text-[color:var(--wb-text-faint)]',
              )}
            />
            <span className="absolute bottom-3 left-3.5 text-[11.5px] text-[var(--wb-text-faint)]">
              {films.enabled === false ? t('visualise.generatingHint') : t('visualise.videoHint')}
            </span>
            <div className={wbStyles.composer.actionsRow}>
              <button
                type="submit"
                data-testid="workspace-visualise-generate"
                aria-label={t('visualise.generate')}
                title={t('visualise.generate')}
                disabled={!topic.trim()}
                className={wbStyles.composer.sendAction}
              >
                <ArrowUp className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* ── The video pane: the classroom's right column. ── */}
      <section
        aria-label={playing?.title ?? t('visualise.playsHere')}
        className="ws-pane ws-pane-last order-1 flex min-w-0 shrink-0 flex-col md:order-2 md:h-full md:flex-1 md:shrink"
        data-testid="visualise-stage"
      >
        <header className="ws-pane-head flex shrink-0 items-center gap-2 px-4">
          {playing ? (
            <>
              {playing.film ? (
                <Clapperboard className="size-3.5 shrink-0 text-[#12B8A1]" aria-hidden="true" />
              ) : (
                <GraduationCap className="size-3.5 shrink-0 text-[#12B8A1]" aria-hidden="true" />
              )}
              <p className="ws-pane-title min-w-0 flex-1 truncate">{playing.title}</p>
              <span className="ws-pane-eyebrow shrink-0">
                {playing.film ? t('visualise.kindVideo') : t('visualise.kindLesson')}
              </span>
            </>
          ) : (
            <p className="ws-pane-title min-w-0 flex-1 truncate text-[color:var(--ws-ink-mute)]">
              {t('visualise.playsHere')}
            </p>
          )}
        </header>

        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto p-4 md:justify-center md:p-8">
          <div className="w-full max-w-[1040px]">
            {playing?.film ? (
              <VisualiseFilm
                key={playing.id + playing.createdAt}
                video={{
                  title: playing.title,
                  html: playing.film.html,
                  steps: playing.film.steps,
                }}
                className="overflow-hidden rounded-[14px] border border-[color:var(--ws-line)] shadow-[0_24px_60px_-30px_rgba(2,43,66,0.55)]"
                frameClassName="aspect-video"
                endActions={
                  <button
                    type="button"
                    data-testid="visualise-practise"
                    onClick={() => askTutor(playing.topic)}
                    disabled={lessonLoading}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#12B8A1] px-4 text-sm font-semibold text-[#022B42] hover:bg-[#12B8A1]/90 disabled:opacity-60"
                  >
                    {lessonLoading ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <GraduationCap className="size-4" aria-hidden="true" />
                    )}
                    {lessonLoading ? t('visualise.generating') : t('visualise.tryWithTutor')}
                  </button>
                }
              />
            ) : playing ? (
              <VisualiseViewer key={playing.id + playing.createdAt} video={playing} />
            ) : (
              // Where the video will play: a quiet 16:9 frame, busy while one is made.
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-[color:var(--ws-line)] bg-[#022b42]/[0.04] px-6 text-center dark:bg-white/[0.03]">
                {makingVideo ? (
                  <>
                    <Loader2 className="size-6 animate-spin text-[#12B8A1]" aria-hidden="true" />
                    <p className="max-w-[360px] text-[13px] leading-relaxed text-[color:var(--ws-ink-mute)]">
                      {t('visualise.videoMaking')}
                    </p>
                  </>
                ) : (
                  <>
                    <span className="grid size-11 place-items-center rounded-full bg-[#12B8A1]/15 text-[#12B8A1]">
                      <Play className="ml-0.5 size-5" aria-hidden="true" />
                    </span>
                    <p className="text-[13px] text-[color:var(--ws-ink-mute)]">
                      {t('visualise.playsHere')}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

/** What came back for one ask: being made, ready to watch, or failed. */
function AskReply({
  item,
  onOpen,
  makingText,
}: {
  readonly item: Ask;
  readonly onOpen: (id: string) => void;
  readonly makingText: string;
}) {
  const { t } = useI18n();
  if (item.status === 'making') {
    return (
      <p className="flex items-start gap-2 text-[12.5px] leading-relaxed text-[var(--wb-text-muted)]">
        <Loader2
          className="mt-[3px] size-3.5 shrink-0 animate-spin text-[#12B8A1]"
          aria-hidden="true"
        />
        <span>{makingText}</span>
      </p>
    );
  }
  if (item.status === 'failed') {
    return (
      <p role="alert" className={wbStyles.systemNotice.row} data-tone="error">
        <CircleAlert
          className="mt-[2px] size-3.5 shrink-0 text-[var(--wb-danger)]"
          aria-hidden="true"
        />
        <span className="text-[12.5px] leading-relaxed">{item.error}</span>
      </p>
    );
  }
  const savedId = item.savedId;
  return (
    <div className="flex items-center gap-2 text-[12.5px] text-[var(--wb-text-muted)]">
      <span className="min-w-0 flex-1">
        {item.kind === 'video' ? t('visualise.videoReadyReply') : t('visualise.lessonReadyReply')}
      </span>
      {savedId ? (
        <button
          type="button"
          onClick={() => onOpen(savedId)}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--wb-line)] px-2.5 py-1 text-[12px] font-medium text-[var(--wb-text)] transition-colors hover:border-[#12B8A1]"
        >
          <Play className="size-3" aria-hidden="true" />
          {t('visualise.watch')}
        </button>
      ) : null}
    </div>
  );
}
