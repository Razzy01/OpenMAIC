/**
 * One Visualise scene job (see ../route.ts).
 *
 * GET    the job, with its finished scene when it is ready, for the classroom
 *        to place after its slide.
 * DELETE forgets the job: once the scene is placed, or when the student
 *        dismisses a failed one.
 *
 * Another student's job answers the same 404 as a missing one.
 */
import type { NextRequest } from 'next/server';

import { ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { sceneJobs } from '@/lib/visualise/video/scene-jobs';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    const { id } = await params;
    const job = sceneJobs().get(ownerId, id);
    if (!job) return ownerNotFound(headers);
    return ownerJson({ success: true, job }, 200, headers);
  });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    const { id } = await params;
    if (!sceneJobs().forget(ownerId, id)) return ownerNotFound(headers);
    return ownerJson({ success: true }, 200, headers);
  });
}
