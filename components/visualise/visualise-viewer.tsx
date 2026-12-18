'use client';

import type { SavedVisualisation } from '@/lib/visualise/library';

import { TutorBoard } from './tutor-board';
import { VisualisePlayer } from './visualise-player';

/** A saved item: a tutor lesson on the board, or (made before lessons) a compiled video. */
export function VisualiseViewer({ video }: { video: SavedVisualisation }) {
  if (video.lesson) return <TutorBoard lesson={video.lesson} />;
  if (video.html) return <VisualisePlayer video={{ ...video, html: video.html }} />;
  return null;
}
