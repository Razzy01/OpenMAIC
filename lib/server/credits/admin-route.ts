/**
 * The gate every admin credit route goes through: credits on, a signed-in
 * owner with the `admin` role (Supabase `app_metadata.role = "admin"`, which
 * only the project's service role can set). Anyone else gets a 403 and
 * nothing is read.
 */
import { ownerApiError } from '@/lib/server/agent-runtime/route-response';
import { OWNER_ROLES } from '@/lib/server/identity/types';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

import { creditDatabase, isCreditsEnabled, type CreditDatabase } from './store';

export interface CreditAdminContext {
  /** The admin's own owner id, recorded as the actor of every change. */
  readonly actor: string;
  readonly db: CreditDatabase;
}

export function withCreditAdmin(
  req: Request,
  handler: (context: CreditAdminContext, headers: Headers) => Promise<Response>,
): Promise<Response> {
  return withRequestOwner(req, async ({ ownerId, roles }, headers) => {
    if (!isCreditsEnabled()) {
      return ownerApiError('INVALID_REQUEST', 409, 'Credits are not switched on', headers);
    }
    if (!roles.has(OWNER_ROLES.admin)) {
      return ownerApiError('ADMIN_ONLY', 403, 'This is for Studyzi admins only', headers);
    }
    return handler({ actor: ownerId, db: await creditDatabase() }, headers);
  });
}

/** The JSON body of a request, or null when there is none or it is not an object. */
export async function jsonBody(req: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await req.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}
