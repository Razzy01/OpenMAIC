import { redirect } from 'next/navigation';

import { UpdatePasswordCard } from '@/components/auth/update-password-card';
import { isSupabaseAuthEnabled } from '@/lib/auth/supabase-env';

/** Where a password-reset email lands, after `/auth/confirm` signed the student in. */
export default function UpdatePasswordPage() {
  if (!isSupabaseAuthEnabled()) redirect('/');
  return <UpdatePasswordCard />;
}
