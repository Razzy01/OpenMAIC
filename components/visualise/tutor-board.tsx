'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import {
  ArrowRight,
  HelpCircle,
  Loader2,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Lightbulb,
  CheckCircle2,
  MessageCircle,
  XCircle,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { renderVisualLatex } from '@/lib/visualise/latex';
import { speakingSeconds, type BoardLine, type Lesson } from '@/lib/visualise/lesson';

import { TutorGraph } from './tutor-graph';
import { useTutorVoice } from './use-tutor-voice';

type Phase = 'ready' | 'asking' | 'writing' | 'waiting' | 'explaining' | 'done';

/** Seconds for the pen to write one board line. */
const WRITE_SECONDS = 1.5;

const BOARD_CSS = `
@keyframes tutor-write { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
@keyframes tutor-fade { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@keyframes tutor-draw { to { stroke-dashoffset: 0; } }
.tutor-write { clip-path: inset(0 100% 0 0); animation: tutor-write ${WRITE_SECONDS}s cubic-bezier(.45,.05,.35,1) forwards; }
.tutor-note, .tutor-pop { opacity: 0; animation: tutor-fade .5s ease-out forwards; }
.tutor-draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: tutor-draw 1.8s ease-in-out forwards; }
.tutor-board .katex-display { margin: 0; text-align: left; }
.tutor-board .katex-display > .katex { text-align: left; }
.tutor-board { scrollbar-color: rgba(255,255,255,.25) transparent; scrollbar-width: thin; }
.tutor-board ::-webkit-scrollbar { width: 6px; height: 6px; }
.tutor-board ::-webkit-scrollbar-track { background: transparent; }
.tutor-board ::-webkit-scrollbar-thumb { background: rgba(255,255,255,.25); border-radius: 3px; }
@media (prefers-reduced-motion: reduce) {
  .tutor-write, .tutor-note, .tutor-pop, .tutor-draw { animation-duration: .01s !important; animation-delay: 0s !important; }
}`;

function BoardTex({ source }: { source: string }) {
  const html = useMemo(() => {
    try {
      return renderVisualLatex(source, true);
    } catch {
      return null;
    }
  }, [source]);
  return html ? (
    <div dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <div className="font-mono">{source}</div>
  );
}

function Line({
  line,
  delay,
  animate,
  dim,
}: {
  line: BoardLine;
  delay: number;
  animate: boolean;
  dim: boolean;
}) {
  return (
    <div
      className={cn(
        // The note sits beside the line when there is room and drops under it when not.
        'flex flex-wrap items-center gap-x-6 gap-y-0.5 py-1.5',
        dim && 'opacity-70',
      )}
    >
      <div
        className={cn(
          'max-w-full overflow-x-auto overflow-y-hidden py-1 text-lg sm:text-xl lg:text-2xl',
          animate && 'tutor-write',
        )}
        style={animate ? { animationDelay: `${delay}s` } : undefined}
      >
        <BoardTex source={line.latex} />
      </div>
      {line.note ? (
        <div
          className={cn(
            'min-w-[10rem] flex-1 text-sm italic text-[#9FB6C2]',
            animate && 'tutor-note',
          )}
          style={animate ? { animationDelay: `${delay + WRITE_SECONDS * 0.7}s` } : undefined}
        >
          <span className="text-[#12B8A1] not-italic">✎</span> {line.note}
        </div>
      ) : null}
    </div>
  );
}

interface Explanation {
  say: string;
  write: BoardLine[];
}

interface Verdict {
  correct: boolean;
  feedback: string;
}

/** A "Your turn" question waiting for the student, as the conversation beside the board sees it. */
export interface BoardQuestion {
  question: string;
  expected: string;
  /** The working on the board so far, LaTeX lines. */
  board: string[];
}

/** What the conversation beside the board can do to it. */
export interface TutorBoardControl {
  /** The tutor marked the student's answer in the conversation: say it, and move on when right. */
  answered(correct: boolean, feedback: string): void;
}

/**
 * A Visualise lesson played the way a tutor gives it: the board fills one
 * step at a time while the tutor speaks, and it waits after every step for
 * Next, Say that again or I'm lost here.
 *
 * Beside a conversation with the tutor (`onQuestion`), a "Your turn" question
 * is answered there: the board reports each question it asks, and the
 * conversation tells it through `controlRef` how the answer was marked. On its
 * own, the board takes the answer in a box of its own.
 */
export function TutorBoard({
  lesson,
  onQuestion,
  controlRef,
}: {
  lesson: Lesson;
  onQuestion?: (question: BoardQuestion | null) => void;
  controlRef?: Ref<TutorBoardControl>;
}) {
  const inChat = !!onQuestion;
  const { t, locale } = useI18n();
  const voice = useTutorVoice(locale);
  const [index, setIndex] = useState(-1);
  const [phase, setPhase] = useState<Phase>('ready');
  const [caption, setCaption] = useState('');
  /** Bumped to replay the current step's writing animation. */
  const [writeRun, setWriteRun] = useState(0);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [lostError, setLostError] = useState(false);
  /** The student's reply to the current "Your turn" question, and its marking. */
  const [reply, setReply] = useState('');
  const [checking, setChecking] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [checkError, setCheckError] = useState(false);
  const runRef = useRef(0);
  const boardRef = useRef<HTMLDivElement>(null);
  const steps = lesson.steps;
  const last = steps.length - 1;

  const playStep = useCallback(
    async (i: number, opts: { skipAsk?: boolean; afterAsk?: boolean } = {}) => {
      const run = ++runRef.current;
      voice.stop();
      const step = steps[i];
      setIndex(i);
      setExplanation(null);
      setLostError(false);
      if (!opts.afterAsk) {
        setReply('');
        setVerdict(null);
      }
      setCheckError(false);
      setChecking(false);
      if (step.ask && !opts.skipAsk) {
        setPhase('asking');
        setCaption(step.ask.question);
        await voice.speak(step.ask.question);
        return;
      }
      setPhase('writing');
      setWriteRun((n) => n + 1);
      const said = opts.afterAsk && step.ask ? `${step.ask.answer} ${step.say}` : step.say;
      setCaption(said);
      const nextStep = steps[i + 1];
      voice.prefetch(nextStep?.ask?.question ?? nextStep?.say);
      const speech = speakingSeconds(step.say);
      const writing = step.write.length
        ? 0.6 + lineGap(speech, step.write.length) * (step.write.length - 1) + WRITE_SECONDS
        : 0;
      await Promise.all([
        voice.speak(said),
        new Promise((resolve) => setTimeout(resolve, writing * 1000)),
      ]);
      if (runRef.current !== run) return;
      setPhase(i === last ? 'done' : 'waiting');
    },
    [last, steps, voice],
  );

  const explain = useCallback(async () => {
    const run = ++runRef.current;
    voice.stop();
    setPhase('explaining');
    setLostError(false);
    const step = steps[index];
    try {
      const res = await fetch('/api/visualise/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lessonTitle: lesson.title,
          problem: lesson.problem,
          board: steps.slice(0, index).flatMap((s) => s.write.map((l) => l.latex)),
          said: step.say,
          written: step.write.map((l) => l.latex),
          language: locale,
        }),
      });
      const data = (await res.json().catch(() => null)) as { explanation?: Explanation } | null;
      if (!res.ok || !data?.explanation) throw new Error(`HTTP ${res.status}`);
      if (runRef.current !== run) return;
      setExplanation(data.explanation);
      setWriteRun((n) => n + 1);
      setCaption(data.explanation.say);
      // The buttons come back while the tutor talks, as they do on a normal step.
      setPhase(index === last ? 'done' : 'waiting');
      await voice.speak(data.explanation.say);
    } catch (error) {
      console.warn('[visualise] explain failed', error);
      if (runRef.current === run) {
        setLostError(true);
        setPhase(index === last ? 'done' : 'waiting');
      }
    }
  }, [index, last, lesson.problem, lesson.title, locale, steps, voice]);

  /**
   * Mark the reply to the current question (`/api/visualise/check`). Right:
   * say so, then show the step as "Show me" would. Not right: the tutor's
   * hint, and the student tries again or taps Show me.
   */
  const check = useCallback(async () => {
    const step = steps[index];
    const answer = reply.trim();
    if (!step?.ask || !answer || checking) return;
    const run = runRef.current;
    voice.stop();
    setChecking(true);
    setCheckError(false);
    setVerdict(null);
    try {
      const res = await fetch('/api/visualise/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lessonTitle: lesson.title,
          question: step.ask.question,
          expected: step.ask.answer,
          reply: answer,
          board: steps.slice(0, index).flatMap((s) => s.write.map((l) => l.latex)),
          language: locale,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        correct?: boolean;
        feedback?: string | null;
      } | null;
      if (!res.ok || typeof data?.correct !== 'boolean') throw new Error(`HTTP ${res.status}`);
      if (runRef.current !== run) return;
      const feedback =
        data.feedback || (data.correct ? t('visualise.correct') : t('visualise.notQuite'));
      setVerdict({ correct: data.correct, feedback });
      setChecking(false);
      await voice.speak(feedback);
      if (data.correct && runRef.current === run) {
        await playStep(index, { skipAsk: true, afterAsk: true });
      }
    } catch (error) {
      console.warn('[visualise] check failed', error);
      if (runRef.current === run) {
        setChecking(false);
        setCheckError(true);
      }
    }
  }, [checking, index, lesson.title, locale, playStep, reply, steps, t, voice]);

  // Beside a conversation: tell it about each question asked, and take its marking.
  const onQuestionRef = useRef(onQuestion);
  useEffect(() => {
    onQuestionRef.current = onQuestion;
  }, [onQuestion]);
  useEffect(() => {
    const step = index >= 0 ? steps[index] : undefined;
    onQuestionRef.current?.(
      phase === 'asking' && step?.ask
        ? {
            question: step.ask.question,
            expected: step.ask.answer,
            board: steps.slice(0, index).flatMap((s) => s.write.map((l) => l.latex)),
          }
        : null,
    );
  }, [index, phase, steps]);
  useEffect(() => () => onQuestionRef.current?.(null), []);
  useImperativeHandle(
    controlRef,
    () => ({
      answered(correct: boolean, feedback: string) {
        const run = runRef.current;
        voice.stop();
        setVerdict({ correct, feedback });
        void (async () => {
          await voice.speak(feedback);
          if (correct && runRef.current === run) {
            await playStep(index, { skipAsk: true, afterAsk: true });
          }
        })();
      },
    }),
    [index, playStep, voice],
  );

  // Keep the newest writing in view.
  useEffect(() => {
    const board = boardRef.current;
    if (board) board.scrollTo({ top: board.scrollHeight, behavior: 'smooth' });
  }, [index, writeRun, phase]);

  // The board shows every step since the last wipe; a question hides its step's lines.
  const firstShown = useMemo(() => {
    let start = 0;
    for (let i = 0; i <= index; i++) if (steps[i].clear) start = i;
    return start;
  }, [index, steps]);
  const shown = index >= 0 ? steps.slice(firstShown, index + 1) : [];
  const graph = [...shown].reverse().find((s) => s.graph)?.graph;
  const question = index >= 0 ? steps[index].ask?.question : undefined;

  return (
    <div className="flex flex-col gap-3" data-testid="tutor-board">
      <style>{BOARD_CSS}</style>
      <div className="tutor-board relative overflow-hidden rounded-xl bg-[#022B42] text-[#F2F8FA] shadow-inner">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2 text-xs text-[#9FB6C2]">
          <span className="truncate font-medium uppercase tracking-wider">
            Studyzi · {lesson.title}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {index >= 0 ? t('visualise.stepOf', { current: index + 1, total: steps.length }) : null}
            <button
              type="button"
              onClick={voice.toggleMuted}
              aria-label={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
              title={voice.muted ? t('visualise.unmute') : t('visualise.mute')}
              className="rounded p-1 hover:bg-white/10"
            >
              {voice.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            </button>
          </span>
        </div>

        <div className={cn('grid gap-4 p-4 sm:p-6', graph && 'lg:grid-cols-[minmax(0,1fr)_42%]')}>
          <div ref={boardRef} className="max-h-[52vh] min-h-[16rem] overflow-y-auto pr-1">
            {lesson.problem ? (
              <div className="mb-3 rounded-lg border border-[#F5D65B]/50 px-3 py-2 text-lg sm:text-2xl">
                <BoardTex source={lesson.problem} />
              </div>
            ) : null}
            {index < 0 ? (
              <div className="flex min-h-[12rem] flex-col items-center justify-center gap-4 text-center">
                <p className="text-xl font-semibold sm:text-2xl">{lesson.title}</p>
                {lesson.subtitle ? (
                  <p className="text-sm text-[#9FB6C2]">{lesson.subtitle}</p>
                ) : null}
                <Button
                  type="button"
                  size="lg"
                  className="bg-[#12B8A1] text-[#022B42] hover:bg-[#12B8A1]/90"
                  onClick={() => void playStep(0)}
                >
                  <Play className="size-4" aria-hidden="true" />
                  {t('visualise.start')}
                </Button>
              </div>
            ) : null}
            {shown.map((step, k) => {
              const i = firstShown + k;
              const current = i === index;
              const hidden = current && phase === 'asking';
              return (
                <div key={current ? `${i}-${writeRun}` : i} className="mb-2">
                  {step.heading && !hidden ? (
                    <div
                      className={cn(
                        'mt-2 text-xs font-semibold uppercase tracking-widest text-[#12B8A1]',
                        current && 'tutor-note',
                      )}
                    >
                      {step.heading}
                    </div>
                  ) : null}
                  {!hidden
                    ? step.write.map((line, j) => (
                        <Line
                          key={j}
                          line={line}
                          animate={current}
                          dim={!current}
                          delay={0.6 + lineGap(speakingSeconds(step.say), step.write.length) * j}
                        />
                      ))
                    : null}
                </div>
              );
            })}
            {explanation && explanation.write.length ? (
              <div
                key={`explain-${writeRun}`}
                className="mt-2 rounded-lg border border-[#EE4623]/60 bg-[#EE4623]/10 px-3 py-2"
              >
                <div className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-widest text-[#EE4623]">
                  <Lightbulb className="size-3.5" aria-hidden="true" />
                  {t('visualise.anotherWay')}
                </div>
                {explanation.write.map((line, j) => (
                  <Line
                    key={j}
                    line={line}
                    animate
                    dim={false}
                    delay={
                      0.4 + lineGap(speakingSeconds(explanation.say), explanation.write.length) * j
                    }
                  />
                ))}
              </div>
            ) : null}
          </div>
          {graph ? (
            <div key={JSON.stringify(graph)} className="self-center">
              <TutorGraph graph={graph} />
            </div>
          ) : null}
        </div>

        {phase === 'asking' && question ? (
          <div className="mx-4 mb-4 rounded-lg border border-[#F5D65B]/60 bg-[#F5D65B]/10 p-3 sm:mx-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#F5D65B]">
              {t('visualise.yourTurn')}
            </p>
            <p className="mt-1 text-base sm:text-lg">{question}</p>
            {inChat ? (
              <p
                className="mt-2 flex items-center gap-1.5 text-sm text-[#F5D65B]"
                data-testid="tutor-answer-in-chat"
              >
                <MessageCircle className="size-4 shrink-0" aria-hidden="true" />
                {t('visualise.answerInChat')}
              </p>
            ) : null}
            {inChat ? null : (
              <form
                className="mt-3 flex flex-col gap-2 sm:flex-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  void check();
                }}
              >
                <label className="sr-only" htmlFor="tutor-answer">
                  {t('visualise.answerLabel')}
                </label>
                <input
                  id="tutor-answer"
                  data-testid="tutor-answer"
                  value={reply}
                  onChange={(event) => {
                    setReply(event.target.value);
                    if (verdict && !verdict.correct) setVerdict(null);
                  }}
                  placeholder={t('visualise.answerPlaceholder')}
                  maxLength={300}
                  disabled={checking}
                  autoComplete="off"
                  className="h-10 min-w-0 flex-1 rounded-lg border border-white/15 bg-white/10 px-3 text-[15px] text-[#F2F8FA] outline-none transition-colors placeholder:text-[#9FB6C2] focus:border-[#F5D65B]/70 focus:bg-white/[0.14] disabled:opacity-60"
                />
                <Button
                  type="submit"
                  data-testid="tutor-answer-check"
                  disabled={!reply.trim() || checking}
                  className="h-10 bg-[#F5D65B] text-[#022B42] hover:bg-[#F5D65B]/90"
                >
                  {checking ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  )}
                  {checking ? t('visualise.checking') : t('visualise.check')}
                </Button>
              </form>
            )}
            {verdict ? (
              <p
                role="status"
                data-testid="tutor-answer-verdict"
                className={cn(
                  'mt-2 flex items-start gap-1.5 text-sm',
                  verdict.correct ? 'text-[#12B8A1]' : 'text-[#FF9A7F]',
                )}
              >
                {verdict.correct ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                )}
                <span>{verdict.feedback}</span>
              </p>
            ) : checkError ? (
              <p role="alert" className="mt-2 text-sm text-[#FF9A7F]">
                {t('visualise.checkFailed')}
              </p>
            ) : inChat ? null : (
              <p className="mt-2 text-xs text-[#9FB6C2]">{t('visualise.thinkFirst')}</p>
            )}
          </div>
        ) : null}

        {index >= 0 && phase !== 'asking' && caption ? (
          <div
            className="flex items-start gap-2 border-t border-white/10 bg-black/20 px-4 py-3 text-sm sm:text-base"
            aria-live="polite"
          >
            <Volume2
              className={cn(
                'mt-0.5 size-4 shrink-0 text-[#12B8A1]',
                voice.speaking && 'animate-pulse',
              )}
              aria-hidden="true"
            />
            <p>{caption}</p>
          </div>
        ) : null}
      </div>

      {index >= 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {phase === 'asking' ? (
            <Button
              type="button"
              onClick={() => void playStep(index, { skipAsk: true, afterAsk: true })}
            >
              <Lightbulb className="size-4" aria-hidden="true" />
              {t('visualise.showMe')}
            </Button>
          ) : phase === 'done' ? (
            <span className="flex items-center gap-1.5 text-sm font-medium text-teal-700 dark:text-teal-400">
              <CheckCircle2 className="size-4" aria-hidden="true" />
              {t('visualise.lessonDone')}
            </span>
          ) : (
            <Button
              type="button"
              variant={phase === 'waiting' ? 'default' : 'outline'}
              disabled={phase === 'explaining'}
              onClick={() => void playStep(index + 1)}
            >
              {t('visualise.next')}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={phase === 'explaining'}
            onClick={() => void playStep(index, { skipAsk: phase !== 'asking' })}
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            {t('visualise.again')}
          </Button>
          {phase !== 'asking' ? (
            <Button
              type="button"
              variant="outline"
              disabled={phase === 'explaining'}
              onClick={() => void explain()}
            >
              {phase === 'explaining' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <HelpCircle className="size-4" aria-hidden="true" />
              )}
              {phase === 'explaining' ? t('visualise.explaining') : t('visualise.lost')}
            </Button>
          ) : null}
          {phase === 'done' ? (
            <Button type="button" variant="ghost" onClick={() => void playStep(0)}>
              {t('visualise.restart')}
            </Button>
          ) : null}
          {lostError ? (
            <span role="alert" className="text-sm text-red-600 dark:text-red-400">
              {t('visualise.lostFailed')}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Seconds between the lines of one step, so the pen keeps pace with the voice. */
function lineGap(speechSeconds: number, lines: number): number {
  if (lines <= 1) return 0;
  return Math.max(WRITE_SECONDS + 0.4, (speechSeconds - WRITE_SECONDS) / lines);
}
