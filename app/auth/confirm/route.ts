import type { EmailOtpType } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';

import { safeNextPath } from '@/lib/auth/supabase-env';
import { supabaseForRequest } from '@/lib/auth/supabase-server';
import { createLogger } from '@/lib/logger';

export const runtime = 'nodejs';

const log = createLogger('StudentAccounts');

/**
 * GET /auth/confirm — where Supabase sends a student back to after they click
 * the link in a confirmation or password-reset email, or after "Continue
 * with Google". It turns the one-time code (or token hash) in the link into a
 * session cookie, then goes on to `next`. A link that is used up or expired
 * lands on the sign-in page with a note.
 */
/**
 * A same-site redirect with a relative Location. Behind a proxy or tunnel the
 * server's own `request.url` is its internal address (https://localhost:3000),
 * so an absolute URL built from it sends the student somewhere unreachable.
 * The browser resolves a relative Location against the address it is really on.
 */
function redirectTo(path: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: path } });
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const next = safeNextPath(params.get('next'));
  const supabase = await supabaseForRequest();
  if (!supabase) return redirectTo('/');

  const code = params.get('code');
  const tokenHash = params.get('token_hash');
  const type = params.get('type') as EmailOtpType | null;
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : { error: new Error('no code in the link') };

  if (error) {
    log.warn('Confirmation link refused:', error.message);
    return redirectTo('/login?error=link');
  }
  return redirectTo(next);
}
