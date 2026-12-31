/**
 * `/visualise` — "Visualise any topic" and "My videos".
 *
 * A student types any topic and gets an animated, step-by-step explainer
 * without opening a course; every video they make is kept on this device to
 * rewatch. `?topic=` (from the home page box) starts generating at once.
 *
 * With the workspace on, Visualise is a page of the workspace (its rail
 * destination), so this address sends there, topic included; without it the
 * stand-alone page stays as it was.
 */
import { redirect } from 'next/navigation';

import { VisualiseLibraryPage } from '@/components/visualise/visualise-library-page';
import { isWorkbenchEntryEnabled } from '@/lib/workbench/entry-gate';

export const dynamic = 'force-dynamic';

export default async function VisualisePage({
  searchParams,
}: {
  searchParams: Promise<{ topic?: string | string[] }>;
}) {
  if (isWorkbenchEntryEnabled()) {
    const raw = (await searchParams).topic;
    const topic = (Array.isArray(raw) ? raw[0] : raw)?.slice(0, 300);
    redirect(`/workspace?view=visualise${topic ? `&topic=${encodeURIComponent(topic)}` : ''}`);
  }
  return <VisualiseLibraryPage />;
}
