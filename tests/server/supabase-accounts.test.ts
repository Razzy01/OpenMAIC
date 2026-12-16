import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import {
  isAuthPublicPath,
  safeNextPath,
  supabaseAuthSettings,
  SESSION_LIVE_COOKIE,
  SESSION_ONLY_COOKIE,
} from '@/lib/auth/supabase-env';
import { supabaseMiddleware } from '@/lib/auth/supabase-middleware';
import { supabaseOwnerAuthMethod } from '@/lib/server/identity/supabase';

const SETTINGS = {
  url: 'https://example-project.supabase.co',
  publishableKey: 'sb_publishable_test',
  google: false,
};

describe('Studyzi accounts: settings', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is off unless both the URL and the publishable key are set', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'k');
    expect(supabaseAuthSettings()).toBeUndefined();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://x.supabase.co/');
    expect(supabaseAuthSettings()).toEqual({
      url: 'https://x.supabase.co',
      publishableKey: 'k',
      google: false,
    });
  });

  it('only offers Google once it is switched on', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'k');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_GOOGLE', 'true');
    expect(supabaseAuthSettings()?.google).toBe(true);
  });
});

describe('Studyzi accounts: where to go after signing in', () => {
  it('keeps same-site paths', () => {
    expect(safeNextPath('/workspace?view=visualise')).toBe('/workspace?view=visualise');
    expect(safeNextPath('/auth/update-password')).toBe('/auth/update-password');
  });

  it('never leaves the site or loops back to a sign-in step', () => {
    for (const value of [
      null,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/login',
      '/login?next=/x',
      '/auth/confirm?code=1',
    ]) {
      expect(safeNextPath(value)).toBe('/');
    }
  });

  it('knows which pages a signed-out visitor may open', () => {
    expect(isAuthPublicPath('/login')).toBe(true);
    expect(isAuthPublicPath('/auth/confirm')).toBe(true);
    expect(isAuthPublicPath('/auth/update-password')).toBe(true);
    expect(isAuthPublicPath('/auth/callback')).toBe(false);
    expect(isAuthPublicPath('/workspace')).toBe(false);
    expect(isAuthPublicPath('/loginx')).toBe(false);
  });
});

describe('Studyzi accounts: owner method', () => {
  const method = supabaseOwnerAuthMethod(SETTINGS);

  it('does not apply without a Supabase session cookie', async () => {
    const result = await method.authenticate({
      headers: new Headers({ cookie: 'openmaic_owner=abc; theme=dark' }),
    });
    expect(result).toEqual({ status: 'not-applicable' });
    expect(await method.authenticate({ headers: new Headers() })).toEqual({
      status: 'not-applicable',
    });
  });

  it('refuses a session cookie that does not verify', async () => {
    const result = await method.authenticate({
      headers: new Headers({ cookie: 'sb-example-project-auth-token=not-a-session' }),
    });
    expect(result.status).toBe('invalid');
  });

  it('describes account owner ids as users, and nothing else', () => {
    expect(method.describeStoredOwner?.('supabase:1f0e')).toEqual({ kind: 'user' });
    expect(method.describeStoredOwner?.('anon_123')).toBeUndefined();
  });
});

describe('Studyzi accounts: middleware (signed out)', () => {
  const run = (path: string, cookie?: string) =>
    supabaseMiddleware(
      new NextRequest(new URL(path, 'https://studyzi.test'), {
        headers: cookie ? { cookie } : {},
      }),
      SETTINGS,
    );

  it('sends a page to the sign-in page, remembering where it was going', async () => {
    const response = await run('/workspace?view=visualise');
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/workspace?view=visualise');
  });

  it('sends the home page to the sign-in page without a next', async () => {
    const response = await run('/');
    expect(new URL(response.headers.get('location')!).search).toBe('');
  });

  it('refuses an API request with 401', async () => {
    const response = await run('/api/visualise/scenes');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ errorCode: 'SIGN_IN_REQUIRED' });
  });

  it('lets the sign-in pages, the health check and static files through', async () => {
    for (const path of ['/login', '/auth/confirm', '/api/health', '/studyzi-mark.svg']) {
      const response = await run(path);
      expect(response.headers.get('location'), path).toBeNull();
      expect(response.status, path).toBe(200);
    }
  });

  it('drops a "remember me: off" session once the browser was restarted', async () => {
    const response = await run(
      '/login',
      `${SESSION_ONLY_COOKIE}=1; sb-example-project-auth-token=stale`,
    );
    const cleared = response.cookies.getAll().map(({ name, value }) => [name, value]);
    expect(cleared).toEqual(
      expect.arrayContaining([
        [SESSION_ONLY_COOKIE, ''],
        ['sb-example-project-auth-token', ''],
      ]),
    );
  });

  it('keeps a "remember me: off" session while the browser stays open', async () => {
    const response = await run('/login', `${SESSION_ONLY_COOKIE}=1; ${SESSION_LIVE_COOKIE}=1`);
    expect(response.cookies.get(SESSION_ONLY_COOKIE)).toBeUndefined();
  });
});
