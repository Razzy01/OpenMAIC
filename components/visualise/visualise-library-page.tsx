'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Film, Loader2, Play, Sparkles, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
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

export function VisualiseLibraryPage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTopic = searchParams.get('topic')?.slice(0, 300) ?? '';
  const [topic, setTopic] = useState(initialTopic);
  const [videos, setVideos] = useState<SavedVisualisation[] | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const playerRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    let live = true;
    listVisualisations()
      .then((list) => live && setVideos(list))
      .catch((error) => {
        console.warn('[visualise] could not read My videos', error);
        if (live) setVideos([]);
      });
    return () => {
      live = false;
    };
  }, []);

  // A topic handed over from the home page starts at once, then leaves the
  // URL so a reload does not generate (and pay for) it again.
  useEffect(() => {
    if (startedRef.current || !initialTopic.trim()) return;
    startedRef.current = true;
    void generate(initialTopic);
    router.replace('/visualise');
  }, [initialTopic, generate, router]);

  const playing =
    (video && video.id === playingId ? video : videos?.find((v) => v.id === playingId)) ??
    (phase === 'ready' ? video : null);

  useEffect(() => {
    if (playing) playerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [playing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(id: string) {
    await deleteVisualisation(id).catch((error) =>
      console.warn('[visualise] delete failed', error),
    );
    if (playingId === id) setPlayingId(null);
    void refresh();
  }

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6">
      <section className="flex flex-col gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Sparkles className="size-5 text-teal-600" aria-hidden="true" />
          {t('visualise.homeTitle')}
        </h1>
        <p className="text-muted-foreground text-sm">{t('visualise.description')}</p>
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void generate(topic);
          }}
        >
          <label className="sr-only" htmlFor="visualise-page-topic">
            {t('visualise.topicLabel')}
          </label>
          <input
            id="visualise-page-topic"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            placeholder={t('visualise.topicPlaceholder')}
            maxLength={300}
            disabled={phase === 'loading'}
            className="h-11 flex-1 rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" disabled={!topic.trim() || phase === 'loading'} className="h-11">
            {phase === 'loading' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="size-4" aria-hidden="true" />
            )}
            {phase === 'loading' ? t('visualise.generating') : t('visualise.generate')}
          </Button>
        </form>
        {phase === 'loading' ? (
          <p className="text-muted-foreground text-xs">{t('visualise.generatingHint')}</p>
        ) : null}
        {phase === 'error' ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {errorText}
          </p>
        ) : null}
      </section>

      {playing ? (
        <section ref={playerRef} className="flex scroll-mt-20 flex-col gap-3">
          <h2 className="text-lg font-semibold">{playing.title}</h2>
          <VisualiseViewer key={playing.id + playing.createdAt} video={playing} />
        </section>
      ) : null}

      <section className="flex flex-col gap-3" data-testid="visualise-my-videos">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Film className="size-4" aria-hidden="true" />
          {t('visualise.myVideos')}
        </h2>
        {videos === null ? (
          <Loader2 className="text-muted-foreground size-4 animate-spin" aria-hidden="true" />
        ) : videos.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('visualise.noVideos')}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {videos.map((v) => (
              <li
                key={v.id}
                className={cn(
                  'group flex flex-col gap-2 rounded-xl border p-3 transition-colors',
                  v.id === playing?.id ? 'border-teal-600' : 'border-border hover:border-teal-500',
                )}
              >
                <button
                  type="button"
                  onClick={() => setPlayingId(v.id)}
                  className="flex flex-col gap-1 text-left"
                >
                  <span className="flex aspect-video items-center justify-center rounded-lg bg-[#022b42] text-white">
                    <Play className="size-8 opacity-80" aria-hidden="true" />
                  </span>
                  <span className="line-clamp-2 text-sm font-medium">{v.title}</span>
                  <span className="text-muted-foreground text-xs">
                    {dateFormat.format(v.createdAt)} · {formatVisualiseClock(v.durationSec)} ·{' '}
                    {t('visualise.stepCount', { count: v.steps.length })}
                  </span>
                </button>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`${t('visualise.delete')}: ${v.title}`}
                    onClick={() => void remove(v.id)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                    {t('visualise.delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
