import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

import { supabaseAuthSettings } from './supabase-env';

/**
 * A Supabase client for a route handler or Server Action, reading and writing
 * the session cookies through `next/headers`. Undefined when accounts are off.
 */
export async function supabaseForRequest() {
  const settings = supabaseAuthSettings();
  if (!settings) return undefined;
  const store = await cookies();
  return createServerClient(settings.url, settings.publishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        for (const { name, value, options } of list) store.set(name, value, options);
      },
    },
  });
}
