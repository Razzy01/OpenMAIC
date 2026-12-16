'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';

import { useI18n } from '@/lib/hooks/use-i18n';
import { supabaseBrowser } from '@/lib/auth/supabase-browser';
import {
  SESSION_LIVE_COOKIE,
  SESSION_ONLY_COOKIE,
  supabaseAuthSettings,
} from '@/lib/auth/supabase-env';
import {
  WorkbenchShellExtensionsProvider,
  type WorkbenchShellExtensions,
} from '@/lib/workbench/shell-extensions';

interface SignedInStudent {
  readonly name: string;
  readonly email: string;
  readonly level: string | null;
}

async function signOut() {
  await supabaseBrowser()?.auth.signOut();
  for (const name of [SESSION_ONLY_COOKIE, SESSION_LIVE_COOKIE]) {
    document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
  }
  window.location.assign('/login');
}

/**
 * The signed-in student in the workspace account block (name, email and
 * level) with "Sign out", through the shell's identity slot
 * (`lib/workbench/shell-extensions.tsx`). Renders its children untouched when
 * accounts are off.
 */
export function AccountShellExtension({ children }: { readonly children?: ReactNode }) {
  const { t } = useI18n();
  const enabled = supabaseAuthSettings() !== undefined;
  const [student, setStudent] = useState<SignedInStudent | null>(null);

  useEffect(() => {
    const supabase = supabaseBrowser();
    if (!supabase) return;
    let live = true;
    void supabase.auth.getUser().then((result: { data: { user: User | null } }) => {
      const user = result.data.user;
      if (!live || !user) return;
      const meta = (user.user_metadata ?? {}) as { full_name?: unknown; level?: unknown };
      setStudent({
        name: typeof meta.full_name === 'string' ? meta.full_name : '',
        email: user.email ?? '',
        level: typeof meta.level === 'string' ? meta.level : null,
      });
    });
    return () => {
      live = false;
    };
  }, []);

  const levelLabel =
    student?.level === 'o-level'
      ? t('auth.oLevel')
      : student?.level === 'a-level'
        ? t('auth.aLevel')
        : null;

  const value = useMemo<WorkbenchShellExtensions>(
    () =>
      student
        ? {
            identity: {
              signedIn: true,
              name: student.name || student.email,
              detail: [student.email, levelLabel].filter(Boolean).join(' · '),
              onSignOut: () => void signOut(),
            },
          }
        : {},
    [student, levelLabel],
  );

  if (!enabled) return <>{children}</>;
  return (
    <WorkbenchShellExtensionsProvider value={value}>{children}</WorkbenchShellExtensionsProvider>
  );
}
