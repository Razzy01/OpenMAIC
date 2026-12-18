import { createServerClient, parseCookieHeader } from '@supabase/ssr';

import {
  SUPABASE_OWNER_PREFIX,
  supabaseAuthSettings,
  type SupabaseAuthSettings,
} from '@/lib/auth/supabase-env';

import type {
  OwnerAuthMethod,
  OwnerAuthMethodResult,
  OwnerAuthRequest,
  OwnerPrincipal,
  StoredOwnerDescription,
} from './types';
import { OWNER_ROLES } from './types';

/**
 * Studyzi student accounts as an owner auth method (see `./types.ts`).
 *
 * The browser holds the Supabase session in `sb-<project>-auth-token`
 * cookies, written by the sign-in page and kept fresh by the middleware. This
 * method verifies the session's access token (`auth.getClaims()`, which checks
 * the signature against the project's published keys) and answers with the
 * account as the owner: `supabase:<user id>`, so every course, chat and asset
 * a student makes is stored under their own account.
 *
 * - No Supabase cookie at all: `not-applicable`. Registered with the anonymous
 *   fallback off (`instrumentation.ts`), so such a request is refused with 401.
 * - A cookie that does not verify (expired beyond refresh, tampered, signed
 *   out elsewhere): `invalid`, also a 401, never quietly another identity.
 * - `admin` comes only from `app_metadata.role`, which a student cannot set
 *   (only the project's service key can).
 */

function hasSupabaseSessionCookie(headers: Headers): boolean {
  const cookie = headers.get('cookie');
  if (!cookie) return false;
  return parseCookieHeader(cookie).some(
    ({ name, value }) => name.startsWith('sb-') && name.includes('-auth-token') && !!value,
  );
}

function principalFor(userId: string, appMetadata: unknown): OwnerPrincipal {
  const role =
    appMetadata && typeof appMetadata === 'object'
      ? (appMetadata as { role?: unknown }).role
      : undefined;
  return {
    ownerId: `${SUPABASE_OWNER_PREFIX}${userId}`,
    kind: 'user',
    roles: new Set(role === 'admin' ? [OWNER_ROLES.admin] : []),
    assurance: 'verified',
    channel: 'web',
  };
}

export async function verifySupabaseSession(
  headers: Headers,
  settings: SupabaseAuthSettings,
): Promise<OwnerAuthMethodResult> {
  if (!hasSupabaseSessionCookie(headers)) return { status: 'not-applicable' };
  const cookies = parseCookieHeader(headers.get('cookie') ?? '').map(({ name, value }) => ({
    name,
    value: value ?? '',
  }));
  const supabase = createServerClient(settings.url, settings.publishableKey, {
    cookies: {
      getAll: () => cookies,
      // The middleware writes refreshed cookies; a route handler only reads.
      setAll: () => {},
    },
  });
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims || typeof claims.sub !== 'string' || !claims.sub) {
    return { status: 'invalid', reason: error?.message ?? 'no verified claims' };
  }
  return { status: 'authenticated', principal: principalFor(claims.sub, claims.app_metadata) };
}

function describeStoredOwner(ownerId: string): StoredOwnerDescription | undefined {
  return ownerId.startsWith(SUPABASE_OWNER_PREFIX) ? { kind: 'user' } : undefined;
}

/** The method `instrumentation.ts` registers when accounts are on. */
export function supabaseOwnerAuthMethod(
  settings: SupabaseAuthSettings | undefined = supabaseAuthSettings(),
): OwnerAuthMethod {
  if (!settings) {
    throw new Error(
      'supabaseOwnerAuthMethod needs NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.',
    );
  }
  return {
    name: 'supabase',
    authenticate: (req: OwnerAuthRequest) => verifySupabaseSession(req.headers, settings),
    describeStoredOwner,
  };
}
