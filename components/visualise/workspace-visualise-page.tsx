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
  Volume2,
  VolumeX,
} from 'lucide-react';

import { SpeechButton } from '@/components/audio/speech-button';
import { wbStyles } from '@/components/workbench/chat/chat-styles';
import { TextBlock } from '@/components/workbench/chat/text-block';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { CHAT_WIDTH_DEFAULT } from '@/lib/workbench/workspace-panes';
import {
  deleteVisualisation,
  listVisualisations,
  type SavedVisualisation,
} from '@/lib/visualise/library';

import { TutorBoard, type BoardQuestion, type TutorBoardControl } from './tutor-board';
import { useTutorVoice } from './use-tutor-voice';
import { useVisualiseFilms } from './use-visualise-films';
import { useVisualiseGenerator } from './use-visualise-generator';
import { VisualiseFilm } from './visualise-film';
import { formatVisualiseClock } from './visualise-player';
import { VisualiseViewer } from './visualise-viewer';

/** The view id of this page in the workspace rail: `/workspace?view=visualise`. */
export const WORKSPACE_VISUALISE_VIEW = 'visualise';

/** A video or lesson being made for the conversation, as it shows it. */
interface Ask {
  key: string;
  type: 'make';
  topic: string;
  kind: 'video' | 'lesson';
  status: 'making' | 'ready' | 'failed';
  /** The video job answering it, for a video. */
  jobId?: string;
  /** The saved item that answered it. */
  savedId?: string;
  error?: string;
}

/** One line of the conversation with the tutor. */
type Item =
  | { key: string; type: 'student'; text: string }
  | { key: string; type: 'tutor'; text: string }
  | { key: string; type: 'error'; text: string }
  | Ask;

/** What the tutor's conversation route answers (`/api/visualise/ask`). */
interface TutorAnswer {
  reply: string | null;
  say?: string;
  action: 'none' | 'video' | 'lesson';
  topic?: string;
  answer?: 'right' | 'wrong' | 'not-an-answer';
}

let itemCount = 0;
function itemKey(prefix: string): string {
  itemCount += 1;
  return `${prefix}-${Date.now()}-${itemCount}`;
}

/** The conversation as the tutor reads it: what each side said, newest last. */
function turnsOf(items: readonly Item[]): { role: 'student' | 'tutor'; text: string }[] {
  const turns: { role: 'student' | 'tutor'; text: string }[] = [];
  for (const item of items) {
    if (item.type === 'student') turns.push({ role: 'student', text: item.text });
    else if (item.type === 'tutor') turns.push({ role: 'tutor', text: item.text });
    else if (item.type === 'make' && item.status === 'ready') {
      turns.push({
        role: 'tutor',
        text: `(I made a ${item.kind === 'video' ? 'video' : 'step-by-step lesson'} on "${item.topic}".)`,
      });
    }
  }
  return turns.slice(-12);
}

/** What is on screen, for the tutor: its title and what its narration says. */
function screenOf(item: SavedVisualisation | null) {
  if (!item) return undefined;
  if (item.film) {
    return {
      kind: 'video' as const,
      title: item.title,
      topic: item.topic,
      narration: item.film.steps.map((step) => step.say),
    };
  }
  if (item.lesson) {
    return {
      kind: 'lesson' as const,
      title: item.title,
      topic: item.topic,
      narration: item.lesson.steps.map((step) => step.say),
    };
  }
  return { kind: 'video' as const, title: item.title, topic: item.topic, narration: [] };
}

/**
 * "Visualise" as a page of the workspace, opened from its rail, for a student
 * who wants to see something explained away from any classroom. It is laid out
 * like a classroom session: the conversation on the left (the student's
 * videos, the conversation with the tutor, and the composer at its foot) and
 * the video on the right, in the same panes, headers and widths.
 *
 * It is a two-way conversation with one tutor (`/api/visualise/ask`). The
 * student names a topic and the tutor makes an animated explainer (the
 * classroom's HyperFrames video, made in the background); they ask about it
 * and the tutor answers, knowing what the video on screen says; they can work
 * through it step by step on the board, and answer its "Your turn" questions
 * in the same conversation. The tutor speaks its replies (mute in the header)
 * and the student can talk with the mic. `?topic=` starts a video at once.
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
  const [asks, setAsks] = useState<Item[]>([]);
  /** The tutor is answering. */
  const [thinking, setThinking] = useState(false);
  /** The board's "Your turn" question, waiting for an answer in the conversation. */
  const [question, setQuestion] = useState<BoardQuestion | null>(null);
  const boardRef = useRef<TutorBoardControl>(null);
  const voice = useTutorVoice(locale);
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
      const index = current.findLastIndex((item) => item.type === 'make' && match(item));
      if (index === -1) return current;
      const next = [...current];
      next[index] = { ...(next[index] as Ask), ...change };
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
        current.some((item) => item.type === 'make' && item.jobId === jobId)
          ? current.map((item) =>
              item.type === 'make' && item.jobId === jobId
                ? { ...item, status: 'failed', error }
                : item,
            )
          : [
              ...current,
              {
                key: jobId,
                type: 'make',
                topic: failedTopic,
                kind: 'video',
                status: 'failed',
                error,
              },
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
        { key: itemKey('lesson'), type: 'make', topic: wanted, kind: 'lesson', status: 'making' },
      ]);
      void generate(wanted);
    },
    [generate],
  );

  /** A video when videos are on here, else (or when the server says so) the tutor. */
  const ask = useCallback(
    async (wanted: string) => {
      const key = itemKey('video');
      setAsks((current) => [
        ...current,
        { key, type: 'make', topic: wanted, kind: 'video', status: 'making' },
      ]);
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

  const playing =
    (fresh && fresh.id === playingId ? fresh : videos?.find((v) => v.id === playingId)) ?? null;

  // Everything said this visit, read by the tutor through a ref so a reply
  // never waits on a re-render.
  const asksRef = useRef<Item[]>([]);
  useEffect(() => {
    asksRef.current = asks;
  }, [asks]);

  const addLine = useCallback((item: Item) => setAsks((current) => [...current, item]), []);

  /** The board asked "Your turn": the question comes into the conversation. */
  const askedRef = useRef<string | null>(null);
  const onBoardQuestion = useCallback(
    (next: BoardQuestion | null) => {
      setQuestion(next);
      const key = next ? `${next.question}\n${next.board.length}` : null;
      if (next && key !== askedRef.current) {
        addLine({
          key: itemKey('turn'),
          type: 'tutor',
          text: t('visualise.yourTurnChat', { question: next.question }),
        });
        requestAnimationFrame(() => inputRef.current?.focus());
      }
      askedRef.current = key;
    },
    [addLine, t],
  );

  /** The student said something: the tutor answers, makes something, or marks it. */
  const talk = useCallback(
    async (said: string) => {
      const waiting = question;
      const student: Item = { key: itemKey('student'), type: 'student', text: said };
      const turns = turnsOf([...asksRef.current, student]);
      addLine(student);
      setThinking(true);
      voice.stop();
      try {
        const res = await fetch('/api/visualise/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            turns,
            onScreen: screenOf(playing),
            pendingQuestion: waiting ?? undefined,
            videosAvailable: films.enabled !== false,
            language: locale,
          }),
        });
        const data = (await res.json().catch(() => null)) as
          | (TutorAnswer & {
              success?: boolean;
            })
          | null;
        if (!res.ok || !data || (data.reply === null && data.answer !== 'right')) {
          throw new Error(`HTTP ${res.status}`);
        }

        if (waiting && (data.answer === 'right' || data.answer === 'wrong')) {
          const correct = data.answer === 'right';
          const feedback =
            data.reply ?? (correct ? t('visualise.correct') : t('visualise.notQuite'));
          addLine({ key: itemKey('tutor'), type: 'tutor', text: feedback });
          // The board says it, and shows the step when the answer is right.
          boardRef.current?.answered(correct, data.say || feedback);
          return;
        }

        const reply = data.reply ?? '';
        addLine({ key: itemKey('tutor'), type: 'tutor', text: reply });
        if (data.action === 'video' && data.topic) void ask(data.topic);
        else if (data.action === 'lesson' && data.topic) askTutor(data.topic);
        void voice.speak(data.say || reply);
      } catch (error) {
        console.warn('[visualise] the tutor could not answer', error);
        // Nothing on screen and nothing made yet: the message is a topic, so make it.
        const madeSomething = asksRef.current.some((item) => item.type === 'make');
        if (!playing && !waiting && !madeSomething) {
          if (films.enabled === false) askTutor(said);
          else void ask(said);
          return;
        }
        addLine({ key: itemKey('error'), type: 'error', text: t('visualise.tutorFailed') });
      } finally {
        setThinking(false);
      }
    },
    [addLine, ask, askTutor, films.enabled, locale, playing, question, t, voice],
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
    if (asks.length > 0 || thinking) threadEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [asks, thinking]);

  const makingVideo = asks.some(
    (a) => a.type === 'make' && a.kind === 'video' && a.status === 'making',
  );

  async function remove(id: string) {
    await deleteVisualisation(id).catch((error) =>
      console.warn('[visualise] delete failed', error),
    );
    if (playingId === id) setPlayingId(null);
    void refresh();
  }

  function submit(said: string = topic) {
    const wanted = said.trim().slice(0, 600);
    if (!wanted || thinking) return;
    setTopic('');
    void talk(wanted);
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
          <button
            type="button"
            onClick={voice.toggleMuted}
            data-testid="visualise-tutor-voice"
            aria-label={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
            title={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
            className="grid size-7 shrink-0 place-items-center rounded-md text-[color:var(--ws-ink-mute)] transition-colors hover:bg-[var(--ws-tint,rgba(0,0,0,0.04))] hover:text-[color:var(--ws-ink)]"
          >
            {voice.muted ? (
              <VolumeX className="size-3.5" aria-hidden="true" />
            ) : (
              <Volume2
                className={cn('size-3.5', voice.speaking && 'animate-pulse text-[#12B8A1]')}
                aria-hidden="true"
              />
            )}
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4" data-testid="visualise-thread">
          {asks.length === 0 ? (
            <p className="pb-4 text-[13px] leading-relaxed text-[color:var(--ws-ink-mute)]">
              {t('visualise.chatIntro')}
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
          <ol className={wbStyles.timeline.root} data-testid="visualise-conversation">
            {asks.map((item) => (
              <li key={item.key} className="flex flex-col gap-2" data-line={item.type}>
                {item.type === 'student' ? (
                  <div className={wbStyles.userBubble.row}>
                    <p className={wbStyles.userBubble.bubble}>{item.text}</p>
                  </div>
                ) : item.type === 'tutor' ? (
                  <div className="text-[13.5px]" data-testid="visualise-tutor-reply">
                    <TextBlock text={item.text} />
                  </div>
                ) : item.type === 'error' ? (
                  <p role="alert" className={wbStyles.systemNotice.row} data-tone="error">
                    <CircleAlert
                      className="mt-[2px] size-3.5 shrink-0 text-[var(--wb-danger)]"
                      aria-hidden="true"
                    />
                    <span className="text-[12.5px] leading-relaxed">{item.text}</span>
                  </p>
                ) : (
                  <AskReply
                    item={item}
                    onOpen={(id) => setPlayingId(id)}
                    makingText={
                      item.kind === 'video' ? t('visualise.videoMaking') : t('visualise.generating')
                    }
                  />
                )}
              </li>
            ))}
            {thinking ? (
              <li
                className="flex items-center gap-2 text-[12.5px] text-[var(--wb-text-muted)]"
                data-testid="visualise-tutor-thinking"
              >
                <Loader2 className="size-3.5 animate-spin text-[#12B8A1]" aria-hidden="true" />
                {t('visualise.tutorThinking')}
              </li>
            ) : null}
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
              placeholder={
                question ? t('visualise.answerPlaceholder') : t('visualise.chatPlaceholder')
              }
              maxLength={600}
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
              <SpeechButton
                size="md"
                disabled={thinking}
                onTranscription={(heard) => {
                  const said = `${topic} ${heard}`.trim();
                  if (!topic.trim()) submit(said);
                  else setTopic(said);
                }}
              />
              <button
                type="submit"
                data-testid="workspace-visualise-generate"
                aria-label={t('visualise.send')}
                title={t('visualise.send')}
                disabled={!topic.trim() || thinking}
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
                    {lessonLoading ? t('visualise.generating') : t('visualise.stepByStep')}
                  </button>
                }
              />
            ) : playing?.lesson ? (
              <TutorBoard
                key={playing.id + playing.createdAt}
                lesson={playing.lesson}
                onQuestion={onBoardQuestion}
                controlRef={boardRef}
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
