/**
 * "My videos": the visualisations a student has generated, kept on this
 * device so they can be rewatched without asking a model again. New items are
 * tutor lessons; items made before lessons existed are compiled videos.
 *
 * A database of its own (`studyzi-visualise`), separate from the app's device
 * cache, so adding or clearing it never migrates anything else. A video is its
 * compiled HTML (tens of kilobytes) plus the storyboard it was made from, so a
 * later version can recompile it with a newer player.
 */
import Dexie, { type EntityTable } from 'dexie';

import type { Lesson } from './lesson';
import type { OverlayStep } from './overlay-store';
import type { Storyboard } from './storyboard';

export interface SavedVisualStep {
  heading: string;
  start: number;
  duration: number;
}

export interface SavedVisualisation {
  id: string;
  /** What the student asked for. */
  topic: string;
  title: string;
  subtitle?: string;
  createdAt: number;
  durationSec: number;
  steps: SavedVisualStep[];
  /** A tutor lesson, played step by step on the board. */
  lesson?: Lesson;
  /**
   * An animated explainer (the classroom's HyperFrames video, made on the
   * Visualise page): the page, and each spoken step with its stretch of the
   * timeline. Played by `VisualiseFilm`.
   */
  film?: { html: string; steps: OverlayStep[] };
  /** Older items: a compiled HyperFrames video and the storyboard it came from. */
  html?: string;
  storyboard?: Storyboard;
}

/** Oldest videos are dropped past this, so the library cannot grow without bound. */
export const VISUALISE_LIBRARY_LIMIT = 200;

class VisualiseLibraryDB extends Dexie {
  videos!: EntityTable<SavedVisualisation, 'id'>;

  constructor() {
    super('studyzi-visualise');
    this.version(1).stores({ videos: 'id, createdAt, topic' });
  }
}

let db: VisualiseLibraryDB | null = null;

function library(): VisualiseLibraryDB {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available');
  db ??= new VisualiseLibraryDB();
  return db;
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function saveVisualisation(
  video: Omit<SavedVisualisation, 'id' | 'createdAt'>,
): Promise<SavedVisualisation> {
  const record: SavedVisualisation = { ...video, id: newId(), createdAt: Date.now() };
  const store = library();
  await store.videos.put(record);
  const count = await store.videos.count();
  if (count > VISUALISE_LIBRARY_LIMIT) {
    const extra = await store.videos
      .orderBy('createdAt')
      .limit(count - VISUALISE_LIBRARY_LIMIT)
      .primaryKeys();
    await store.videos.bulkDelete(extra);
  }
  return record;
}

/** Newest first. */
export async function listVisualisations(): Promise<SavedVisualisation[]> {
  return library().videos.orderBy('createdAt').reverse().toArray();
}

export async function getVisualisation(id: string): Promise<SavedVisualisation | undefined> {
  return library().videos.get(id);
}

export async function deleteVisualisation(id: string): Promise<void> {
  await library().videos.delete(id);
}
