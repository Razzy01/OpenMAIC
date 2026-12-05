'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Pause, Play, RotateCcw, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import { VISUALISE_BRIDGE_SOURCE } from '@/lib/visualise/bridge';

interface VisualiseResult {
  html: string;
  durationSec: number;
  steps: { heading: string; start: number; duration: number }[];
  title: string;
}

interface VisualiseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prefills the topic, e.g. the current scene's title. */
  initialTopic?: string;
  /** Where the student is (course and scene), sent to the model as context. */
  context?: string;
}

type Phase = 'idle' | 'loading' | 'ready' | 'error';

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function VisualiseDialog({ open, onOpenChange, initialTopic, context }: VisualiseDialogProps) {
  const { t, locale } = useI18n();
  const [topic, setTopic] = useState(initialTopic ?? '');
  const [phase, setPhase] = useState<Phase>('idle');
  const [result, setResult] = useState<VisualiseResult | null>(null);
  const [errorText, setErrorText] = useState('');
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) abortRef.current?.abort();
  }, [open]);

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
      if (data.type === 'ready') send('play');
      if (typeof data.t === 'number') setTime(data.t);
      setPlaying(Boolean(data.playing));
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [send]);

  async function generate() {
    const wanted = topic.trim();
    if (!wanted) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('loading');
    setResult(null);
    setTime(0);
    setPlaying(false);
    try {
      const res = await fetch('/api/visualise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: wanted, context, language: locale }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => null)) as
        | (Omit<VisualiseResult, 'title'> & { storyboard?: { title?: string } })
        | null;
      if (!res.ok || !data?.html) throw new Error(`HTTP ${res.status}`);
      setResult({
        html: data.html,
        durationSec: data.durationSec,
        steps: data.steps,
        title: data.storyboard?.title ?? wanted,
      });
      setPhase('ready');
    } catch (error) {
      if (controller.signal.aborted) return;
      setErrorText(t('visualise.failed'));
      setPhase('error');
      console.warn('[visualise] generation failed', error);
    }
  }

  const duration = result?.durationSec ?? 0;
  const currentStep = result
    ? result.steps.findIndex((s) => time >= s.start && time < s.start + s.duration)
    : -1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-[min(96vw,1120px)] sm:max-w-[min(96vw,1120px)] max-h-[96dvh] overflow-y-auto gap-4 p-4 sm:p-6"
        data-testid="visualise-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-teal-600" aria-hidden="true" />
            {result && phase === 'ready' ? result.title : t('visualise.title')}
          </DialogTitle>
          {phase !== 'ready' ? (
            <DialogDescription>{t('visualise.description')}</DialogDescription>
          ) : null}
        </DialogHeader>

        {phase !== 'ready' ? (
          <form
            className="flex flex-col gap-3 sm:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              void generate();
            }}
          >
            <label className="sr-only" htmlFor="visualise-topic">
              {t('visualise.topicLabel')}
            </label>
            <input
              id="visualise-topic"
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              placeholder={t('visualise.topicPlaceholder')}
              maxLength={300}
              disabled={phase === 'loading'}
              className="h-10 flex-1 rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button type="submit" disabled={!topic.trim() || phase === 'loading'} className="h-10">
              {phase === 'loading' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="size-4" aria-hidden="true" />
              )}
              {phase === 'loading' ? t('visualise.generating') : t('visualise.generate')}
            </Button>
          </form>
        ) : null}

        {phase === 'loading' ? (
          <p className="text-muted-foreground text-xs">{t('visualise.generatingHint')}</p>
        ) : null}
        {phase === 'error' ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {errorText}
          </p>
        ) : null}

        {result && phase === 'ready' ? (
          <div className="flex flex-col gap-3">
            <div className="relative w-full overflow-hidden rounded-lg bg-[#022b42] aspect-video">
              <iframe
                ref={frameRef}
                title={result.title}
                srcDoc={result.html}
                sandbox="allow-scripts"
                className="absolute inset-0 size-full border-0"
              />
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
              {result.steps.map((step, i) => (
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

            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPhase('idle');
                  setResult(null);
                }}
              >
                {t('visualise.newTopic')}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
