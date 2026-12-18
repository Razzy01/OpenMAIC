'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, Film } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/hooks/use-i18n';

/** Home page entry: visualise any topic without opening a course. */
export function HomeVisualiseBox({ className }: { className?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [topic, setTopic] = useState('');

  return (
    <section
      className={`w-full rounded-2xl border border-teal-600/25 bg-teal-600/[0.06] p-4 ${className ?? ''}`}
      data-testid="home-visualise"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Eye className="size-4 text-teal-600" aria-hidden="true" />
          {t('visualise.homeTitle')}
        </h2>
        <Link
          href="/visualise"
          className="text-muted-foreground flex items-center gap-1 text-xs hover:text-teal-600"
        >
          <Film className="size-3.5" aria-hidden="true" />
          {t('visualise.myVideos')}
        </Link>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const wanted = topic.trim();
          if (wanted) router.push(`/visualise?topic=${encodeURIComponent(wanted)}`);
        }}
      >
        <label className="sr-only" htmlFor="home-visualise-topic">
          {t('visualise.topicLabel')}
        </label>
        <input
          id="home-visualise-topic"
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
          placeholder={t('visualise.topicPlaceholder')}
          maxLength={300}
          className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button
          type="submit"
          disabled={!topic.trim()}
          className="h-10 bg-teal-600 text-white hover:bg-teal-700"
        >
          {t('visualise.generate')}
        </Button>
      </form>
    </section>
  );
}
