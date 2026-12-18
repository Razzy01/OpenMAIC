import { redirect } from 'next/navigation';

import { LoginCard } from '@/components/auth/login-card';
import { isSupabaseAuthEnabled } from '@/lib/auth/supabase-env';

/** Studyzi sign-in and sign-up (see `components/auth/login-card.tsx`). */
export default async function LoginPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ next?: string; error?: string }>;
}) {
  if (!isSupabaseAuthEnabled()) redirect('/');
  const { next, error } = await searchParams;
  return <LoginCard next={next} linkError={error === 'link'} />;
}
