/**
 * `/visualise` — "Visualise any topic" and "My videos".
 *
 * A student types any topic and gets an animated, step-by-step explainer
 * without opening a course; every video they make is kept on this device to
 * rewatch. `?topic=` (from the home page box) starts generating at once.
 */
import { VisualiseLibraryPage } from '@/components/visualise/visualise-library-page';

export const dynamic = 'force-dynamic';

export default function VisualisePage() {
  return <VisualiseLibraryPage />;
}
