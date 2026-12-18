'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import type { User } from '@supabase/supabase-js';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/hooks/use-i18n';
import { supabaseBrowser } from '@/lib/auth/supabase-browser';
import {
  SESSION_LIVE_COOKIE,
  SESSION_ONLY_COOKIE,
  STUDY_LEVELS,
  supabaseAuthSettings,
  type StudyLevel,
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
 *
 * A student who joined with Google never said O-level or A-level (Google only
 * gives their name and email), so the first time they arrive they are asked
 * once, and the answer is kept in their account like the sign-up form's.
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
      const meta = (user.user_metadata ?? {}) as {
        full_name?: unknown;
        name?: unknown;
        level?: unknown;
      };
      const name =
        typeof meta.full_name === 'string'
          ? meta.full_name
          : typeof meta.name === 'string'
            ? meta.name
            : '';
      setStudent({
        name,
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
    <WorkbenchShellExtensionsProvider value={value}>
      {children}
      {student && !student.level ? (
        <LevelQuestion
          onAnswered={(level) =>
            setStudent((current) => (current ? { ...current, level } : current))
          }
        />
      ) : null}
    </WorkbenchShellExtensionsProvider>
  );
}

/** The one question a Google sign-up skipped: O-level or A-level. */
function LevelQuestion({ onAnswered }: { readonly onAnswered: (level: StudyLevel) => void }) {
  const { t } = useI18n();
  const [saving, setSaving] = useState<StudyLevel | null>(null);
  const [failed, setFailed] = useState(false);

  const choose = async (level: StudyLevel) => {
    const supabase = supabaseBrowser();
    if (!supabase || saving) return;
    setSaving(level);
    setFailed(false);
    const { error } = await supabase.auth.updateUser({ data: { level } });
    if (error) {
      setSaving(null);
      setFailed(true);
      return;
    }
    // A fresh session carries the level to the server (the credit account reads it there).
    await supabase.auth.refreshSession().catch(() => undefined);
    onAnswered(level);
  };

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        showCloseButton={false}
        className="max-w-[400px]"
        data-testid="auth-level-question"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('auth.levelQuestion')}</DialogTitle>
          <DialogDescription>{t('auth.levelWhy')}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {STUDY_LEVELS.map((level) => (
            <Button
              key={level}
              type="button"
              variant="outline"
              className="h-12 text-base"
              disabled={saving !== null}
              data-testid={`auth-level-choose-${level}`}
              onClick={() => void choose(level)}
            >
              {saving === level ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : null}
              {t(level === 'o-level' ? 'auth.oLevel' : 'auth.aLevel')}
            </Button>
          ))}
        </div>
        {failed ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {t('auth.levelFailed')}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
