'use client';

/**
 * "Visualise this slide" on a phone. The phone classroom draws its own small
 * controls over the slide and never mounts the desktop header, so this button
 * brings the same action there: a video made for the current slide and placed
 * after it, or the step-by-step board where videos are not available. It also
 * mounts the job watcher that places a finished video and says it is ready.
 */
import { useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useStageStore } from '@/lib/store';
import { VisualiseDialog } from '@/components/visualise/visualise-dialog';
import {
  canVisualiseScene,
  openSlideVideo,
  useStartVisualiseScene,
  useVisualiseJobFor,
  VisualiseSceneJobs,
} from '@/components/visualise/visualise-scene-jobs';

export function MobileVisualiseButton() {
  const { t } = useI18n();
  const [boardOpen, setBoardOpen] = useState(false);
  const stageName = useStageStore((s) => s.stage?.name);
  const currentSceneId = useStageStore((s) => s.currentSceneId);
  const currentScene = useStageStore((s) =>
    s.currentSceneId ? s.getSceneById(s.currentSceneId) : null,
  );
  const startVisualiseScene = useStartVisualiseScene();
  const making = useVisualiseJobFor(currentSceneId);
  // A video scene is already a video: nothing to visualise there.
  if (currentScene && !canVisualiseScene(currentScene)) return <VisualiseSceneJobs />;

  const open = async () => {
    if (openSlideVideo(currentScene)) return;
    if (currentScene && (await startVisualiseScene(currentScene))) return;
    setBoardOpen(true);
  };
  const label = making ? t('visualise.sceneMaking') : t('visualise.button');

  return (
    <>
      <button
        type="button"
        className="mobile-canvas-visualise"
        data-testid="mobile-classroom-visualise"
        onClick={() => void open()}
        disabled={!!making}
        aria-label={label}
        title={making ? t('visualise.sceneMaking') : t('visualise.buttonHint')}
      >
        {making ? (
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
        ) : (
          <Eye size={18} aria-hidden="true" />
        )}
        <span>{label}</span>
      </button>
      <VisualiseSceneJobs />
      {boardOpen ? (
        <VisualiseDialog
          key={currentSceneId ?? 'none'}
          open={boardOpen}
          onOpenChange={setBoardOpen}
          initialTopic={currentScene?.title}
          context={[stageName, currentScene?.title].filter(Boolean).join(' · ') || undefined}
        />
      ) : null}
    </>
  );
}
