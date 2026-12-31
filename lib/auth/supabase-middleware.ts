import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import {
  isAuthPublicPath,
  safeNextPath,
  SESSION_LIVE_COOKIE,
  SESSION_ONLY_COOKIE,
  type SupabaseAuthSettings,
} from './supabase-env';

/**
 * The middleware half of Studyzi student accounts (sign-in required).
 *
 * On every request it lets Supabase refresh the session (a refreshed token is
 * written to the request, so the route sees it, and to the response, so the
 * browser keeps it), then:
 *
 * - the sign-in pages are open to everyone; a signed-in visitor opening
 *   `/login` goes on to where they were heading;
 * - an API request without a session is refused with 401, except the health
 *   check and the access-code status the root layout asks for;
 * - any other page without a session redirects to `/login?next=<path>`.
 *
 * Static files (a path with an extension) pass, since a signed-out sign-in
 * page needs its images and fonts.
 */

const OPEN_API_PATHS = ['/api/health'];
const OPEN_API_PREFIXES = ['/api/access-code/'];

function isOpenApi(pathname: string): boolean {
  return (
    OPEN_API_PATHS.includes(pathname) ||
    OPEN_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

function isStaticFile(pathname: string): boolean {
  return /\/[^/]+\.[a-z0-9]{2,5}$/i.test(pathname);
}

export async function supabaseMiddleware(
  request: NextRequest,
  settings: SupabaseAuthSettings,
): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;

  // "Remember me" was off and the browser has been restarted since: drop the
  // session before anything reads it.
  const expired: string[] = [];
  if (request.cookies.has(SESSION_ONLY_COOKIE) && !request.cookies.has(SESSION_LIVE_COOKIE)) {
    for (const { name } of request.cookies.getAll()) {
      if (
        name === SESSION_ONLY_COOKIE ||
        (name.startsWith('sb-') && name.includes('-auth-token'))
      ) {
        expired.push(name);
        request.cookies.delete(name);
      }
    }
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(settings.url, settings.publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => {
        for (const { name, value } of cookies) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
      },
    },
  });

  // Verifies the access token (refreshing it first when it has expired).
  const { data } = await supabase.auth.getClaims();
  const signedIn = typeof data?.claims?.sub === 'string' && data.claims.sub !== '';

  for (const name of expired) {
    if (!response.cookies.has(name)) response.cookies.set(name, '', { maxAge: 0, path: '/' });
  }

  const withCookies = (target: NextResponse) => {
    for (const cookie of response.cookies.getAll()) target.cookies.set(cookie);
    return target;
  };

  if (isAuthPublicPath(pathname)) {
    if (signedIn && pathname === '/login') {
      const next = safeNextPath(request.nextUrl.searchParams.get('next'));
      return withCookies(NextResponse.redirect(new URL(next, request.url)));
    }
    return response;
  }
  if (signedIn) return response;

  if (pathname.startsWith('/api/')) {
    if (isOpenApi(pathname)) return response;
    return withCookies(
      NextResponse.json(
        { success: false, errorCode: 'SIGN_IN_REQUIRED', error: 'Sign in required' },
        { status: 401 },
      ),
    );
  }
  if (isStaticFile(pathname)) return response;

  const login = new URL('/login', request.url);
  const next = `${pathname}${search}`;
  if (next !== '/') login.searchParams.set('next', next);
  return withCookies(NextResponse.redirect(login));
}
