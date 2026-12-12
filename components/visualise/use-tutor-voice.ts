'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { ttsSelection } from '@/lib/audio/tts-selection';
import { loadModelCapabilities } from '@/lib/model-settings/capabilities';
import { speakingSeconds } from '@/lib/visualise/lesson';

/** Clips already synthesized this session, by text, so "Say that again" costs nothing. */
const clipCache = new Map<string, Promise<string | null>>();
const CLIP_CACHE_LIMIT = 80;

let serverVoiceBroken = false;

function audioId(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return `visualise-${(h >>> 0).toString(36)}-${text.length}`;
}

/** An object URL for `text` spoken by the workspace's TTS provider, or null to use the browser. */
function serverClip(text: string): Promise<string | null> {
  if (serverVoiceBroken) return Promise.resolve(null);
  const cached = clipCache.get(text);
  if (cached) return cached;
  const clip = (async () => {
    const selection = ttsSelection(await loadModelCapabilities());
    if (!selection || selection.providerId === 'browser-native-tts') return null;
    const res = await fetch('/api/generate/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        audioId: audioId(text),
        ttsVoice: selection.voice,
        ttsSpeed: selection.speed,
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      base64?: string;
      format?: string;
    } | null;
    if (!res.ok || !data?.base64 || !data.format) throw new Error(`TTS HTTP ${res.status}`);
    const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: `audio/${data.format}` }));
  })().catch((error) => {
    console.warn('[visualise] server voice failed, using the browser voice', error);
    serverVoiceBroken = true;
    clipCache.delete(text);
    return null;
  });
  if (clipCache.size >= CLIP_CACHE_LIMIT) {
    const oldest = clipCache.keys().next().value;
    if (oldest !== undefined) clipCache.delete(oldest);
  }
  clipCache.set(text, clip);
  return clip;
}

function pickBrowserVoice(locale: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  const lang = locale.toLowerCase();
  const base = lang.split('-')[0];
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  return (
    matching.find((v) => v.lang.toLowerCase() === lang && /natural|google|neural/i.test(v.name)) ??
    matching.find((v) => /natural|google|neural/i.test(v.name)) ??
    matching.find((v) => v.lang.toLowerCase() === lang) ??
    matching[0]
  );
}

/** Speak sentence by sentence: some browsers cut one long utterance off after ~15 s. */
function speakInBrowser(text: string, locale: string, isCurrent: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setTimeout(resolve, speakingSeconds(text) * 1000);
      return;
    }
    const sentences = text
      .match(/[^.!?]+[.!?]*\s*/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [text];
    const voice = pickBrowserVoice(locale);
    let i = 0;
    const next = () => {
      if (!isCurrent() || i >= sentences.length) return resolve();
      const utterance = new SpeechSynthesisUtterance(sentences[i++]);
      utterance.lang = voice?.lang ?? locale;
      if (voice) utterance.voice = voice;
      utterance.rate = 0.95;
      utterance.onend = next;
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    };
    next();
  });
}

/**
 * The tutor's voice. `speak` resolves when the line has been said (or was cut
 * off by `stop` or another `speak`), so the board can wait for the tutor to
 * finish before offering Next.
 */
export function useTutorVoice(locale: string) {
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const mutedRef = useRef(false);
  const tokenRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    tokenRef.current++;
    audioRef.current?.pause();
    audioRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    wakeRef.current?.();
    wakeRef.current = null;
    setSpeaking(false);
  }, []);

  useEffect(() => stop, [stop]);

  const speak = useCallback(
    async (text: string) => {
      stop();
      const token = tokenRef.current;
      const isCurrent = () => tokenRef.current === token;
      setSpeaking(true);
      try {
        if (mutedRef.current) {
          await new Promise<void>((resolve) => {
            wakeRef.current = resolve;
            setTimeout(resolve, speakingSeconds(text) * 1000);
          });
          return;
        }
        const url = await serverClip(text);
        if (!isCurrent()) return;
        if (url) {
          const audio = new Audio(url);
          audioRef.current = audio;
          await new Promise<void>((resolve) => {
            wakeRef.current = resolve;
            audio.onended = () => resolve();
            audio.onerror = () => resolve();
            audio.play().catch(() => resolve());
          });
        } else {
          await speakInBrowser(text, locale, isCurrent);
        }
      } finally {
        if (isCurrent()) setSpeaking(false);
      }
    },
    [locale, stop],
  );

  /** Start synthesizing a line the tutor will say soon. */
  const prefetch = useCallback((text: string | undefined) => {
    if (text && !mutedRef.current) void serverClip(text);
  }, []);

  const toggleMuted = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    if (mutedRef.current) {
      // Cut the line short; the board moves on as if it had been said.
      audioRef.current?.pause();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      wakeRef.current?.();
      wakeRef.current = null;
    }
  }, []);

  return { speak, stop, prefetch, muted, toggleMuted, speaking };
}
