'use client';

import { createBrowserClient } from '@supabase/ssr';

import { supabaseAuthSettings } from './supabase-env';

type BrowserClient = ReturnType<typeof createBrowserClient>;
let client: BrowserClient | undefined;

/**
 * The browser's Supabase client (one per page), which keeps the session in
 * the `sb-*-auth-token` cookies the server and middleware read. Undefined when
 * accounts are off.
 */
export function supabaseBrowser(): BrowserClient | undefined {
  if (client) return client;
  const settings = supabaseAuthSettings();
  if (!settings) return undefined;
  client = createBrowserClient(settings.url, settings.publishableKey);
  return client;
}
