'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Film, Loader2, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/hooks/use-i18n';

import { useVisualiseGenerator } from './use-visualise-generator';
import { VisualisePlayer } from './visualise-player';

interface VisualiseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prefills the topic, e.g. the current scene's title. */
  initialTopic?: string;
  /** Where the student is (course and scene), sent to the model as context. */
  context?: string;
  /** Start generating `initialTopic` as soon as the dialog opens (the teacher's offer). */
  autoStart?: boolean;
}

export function VisualiseDialog({
  open,
  onOpenChange,
  initialTopic,
  context,
  autoStart = false,
}: VisualiseDialogProps) {
  const { t } = useI18n();
  const [topic, setTopic] = useState(initialTopic ?? '');
  const { phase, video, errorText, generate, reset, cancel } = useVisualiseGenerator();
  const startedRef = useRef(false);

  useEffect(() => {
    if (!open) cancel();
  }, [open, cancel]);

  useEffect(() => {
    if (open && autoStart && !startedRef.current && initialTopic?.trim()) {
      startedRef.current = true;
      void generate(initialTopic, context);
    }
  }, [open, autoStart, initialTopic, context, generate]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-[min(96vw,1120px)] sm:max-w-[min(96vw,1120px)] max-h-[96dvh] overflow-y-auto gap-4 p-4 sm:p-6"
        data-testid="visualise-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-teal-600" aria-hidden="true" />
            {video && phase === 'ready' ? video.title : t('visualise.title')}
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
              void generate(topic, context);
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

        {video && phase === 'ready' ? (
          <div className="flex flex-col gap-3">
            <VisualisePlayer key={video.id + video.createdAt} video={video} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={reset}>
                {t('visualise.newTopic')}
              </Button>
              <Button asChild variant="ghost" size="sm">
                <Link href="/visualise">
                  <Film className="size-4" aria-hidden="true" />
                  {t('visualise.myVideos')}
                </Link>
              </Button>
              {video.id !== 'unsaved' ? (
                <span className="text-muted-foreground text-xs">{t('visualise.savedHint')}</span>
              ) : null}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
