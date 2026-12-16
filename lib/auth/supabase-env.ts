/**
 * Studyzi student accounts (Supabase Auth): the public settings both the
 * browser and the server read.
 *
 * Accounts are on when both `NEXT_PUBLIC_SUPABASE_URL` and
 * `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are set. Both are public by design
 * (the publishable key only lets a browser talk to Supabase Auth), and Next
 * inlines `NEXT_PUBLIC_*` values into the client bundle at build time.
 *
 * With accounts on, sign-in is required: every page except the sign-in pages
 * redirects to `/login`, every API refuses a request without a session, and
 * each student's courses belong to their account (see
 * `lib/server/identity/supabase.ts`). With them off the app behaves exactly as
 * upstream ships it.
 */

export interface SupabaseAuthSettings {
  readonly url: string;
  readonly publishableKey: string;
  /** Whether "Continue with Google" is offered (the Google provider is set up in Supabase). */
  readonly google: boolean;
}

export function supabaseAuthSettings(): SupabaseAuthSettings | undefined {
  // Written out in full so Next can inline them into the browser bundle.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return undefined;
  return {
    url: url.replace(/\/+$/, ''),
    publishableKey,
    google: process.env.NEXT_PUBLIC_SUPABASE_GOOGLE?.trim() === 'true',
  };
}

export function isSupabaseAuthEnabled(): boolean {
  return supabaseAuthSettings() !== undefined;
}

/** Pages a signed-out visitor may open. */
export const AUTH_PUBLIC_PATHS = ['/login', '/auth/confirm', '/auth/update-password'] as const;

export function isAuthPublicPath(pathname: string): boolean {
  return AUTH_PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** Where to send a student after signing in: a same-site path only, never another site. */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return '/';
  }
  const path = value.split('?')[0];
  // Never back to a sign-in step itself (the password-reset page is a real destination).
  return path === '/login' || path.startsWith('/auth/confirm') ? '/' : value;
}

/** The O-level / A-level choice made at sign-up, kept in the account's metadata. */
export const STUDY_LEVELS = ['o-level', 'a-level'] as const;
export type StudyLevel = (typeof STUDY_LEVELS)[number];

/** The owner id an account's courses are stored under. */
export const SUPABASE_OWNER_PREFIX = 'supabase:';

/** "Remember me" off: set while signed in (see `rememberChoice` in the login card). */
export const SESSION_ONLY_COOKIE = 'sz-auth-session-only';
/** "Remember me" off: lives only as long as the browser session. */
export const SESSION_LIVE_COOKIE = 'sz-auth-live';
