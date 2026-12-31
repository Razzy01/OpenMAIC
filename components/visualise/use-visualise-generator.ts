'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { announceCreditsChanged, isCreditsRefusal } from '@/lib/credits/client';
import { useI18n } from '@/lib/hooks/use-i18n';
import { saveVisualisation, type SavedVisualisation } from '@/lib/visualise/library';
import type { Lesson } from '@/lib/visualise/lesson';

export type VisualisePhase = 'idle' | 'loading' | 'ready' | 'error';

interface ApiReply {
  lesson: Lesson;
  durationSec: number;
  steps: SavedVisualisation['steps'];
}

/**
 * Asks /api/visualise for a tutor lesson and saves every one it gets to "My videos".
 * Saving is best effort: a browser without IndexedDB still plays the video.
 */
export function useVisualiseGenerator(
  options: { onSaved?: (video: SavedVisualisation) => void } = {},
) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<VisualisePhase>('idle');
  const [video, setVideo] = useState<SavedVisualisation | null>(null);
  const [errorText, setErrorText] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const onSavedRef = useRef(options.onSaved);
  useEffect(() => {
    onSavedRef.current = options.onSaved;
  }, [options.onSaved]);

  // No abort on unmount: React's development double mount would cancel a
  // request that an auto-start had just made, and a student who leaves the
  // page mid-generation still gets the video saved to "My videos". Callers
  // cancel explicitly (the dialog does when it closes).
  const cancel = useCallback(() => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setPhase('idle');
    setVideo(null);
  }, []);

  const generate = useCallback(
    async (topic: string, context?: string) => {
      const wanted = topic.trim();
      if (!wanted) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setPhase('loading');
      setVideo(null);
      try {
        const res = await fetch('/api/visualise', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic: wanted, context, language: locale }),
          signal: controller.signal,
        });
        if (isCreditsRefusal(res)) {
          if (controller.signal.aborted) return;
          setErrorText(t('credits.notEnough'));
          setPhase('error');
          return;
        }
        const data = (await res.json().catch(() => null)) as ApiReply | null;
        if (!res.ok || !data?.lesson) throw new Error(`HTTP ${res.status}`);
        announceCreditsChanged();
        const made = {
          topic: wanted,
          title: data.lesson.title || wanted,
          subtitle: data.lesson.subtitle,
          durationSec: data.durationSec,
          steps: data.steps,
          lesson: data.lesson,
        };
        let saved: SavedVisualisation;
        try {
          saved = await saveVisualisation(made);
          onSavedRef.current?.(saved);
        } catch (error) {
          console.warn('[visualise] could not save to My videos', error);
          saved = { ...made, id: 'unsaved', createdAt: Date.now() };
        }
        if (controller.signal.aborted) return;
        setVideo(saved);
        setPhase('ready');
      } catch (error) {
        if (controller.signal.aborted) return;
        setErrorText(t('visualise.failed'));
        setPhase('error');
        console.warn('[visualise] generation failed', error);
      }
    },
    [locale, t],
  );

  return { phase, video, errorText, generate, reset, cancel };
}
