/**
 * Admin: find students. GET `?q=` matches email or name (any part, any case);
 * without `q`, the students seen most recently.
 */
import type { NextRequest } from 'next/server';

import { ownerJson } from '@/lib/server/agent-runtime/route-response';
import { searchStudents } from '@/lib/server/credits/admin';
import { withCreditAdmin } from '@/lib/server/credits/admin-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withCreditAdmin(req, async ({ db }, headers) => {
    const q = new URL(req.url).searchParams.get('q') ?? '';
    return ownerJson({ success: true, students: await searchStudents(db.pool, q) }, 200, headers);
  });
}
