'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Coins, ShieldCheck } from 'lucide-react';

import { supabaseAuthSettings } from '@/lib/auth/supabase-env';
import { CREDITS_CHANGED_EVENT, fetchCredits, type CreditsState } from '@/lib/credits/client';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useWorkbenchStore } from '@/lib/workbench/session-store';
import {
  WorkbenchShellExtensionsProvider,
  type WorkbenchShellExtensions,
} from '@/lib/workbench/shell-extensions';

import { CreditsContext } from './credits-context';
import { daysUntil } from './credits-store';
import {
  WORKSPACE_CREDITS_ADMIN_VIEW,
  WorkspaceCreditsAdminPage,
} from './workspace-credits-admin-page';
import { WORKSPACE_CREDITS_VIEW, WorkspaceCreditsPage } from './workspace-credits-page';

/**
 * Studyzi credits in the workspace: the balance in the account block, and a
 * Credits page in the rail (balance, prices, history, bonus codes). Shown only
 * when the server says credits are on; it refreshes whenever something fires
 * `CREDITS_CHANGED_EVENT`, and when the tab comes back into view. Admins also
 * get the Credits admin page (the server checks the role on every call).
 */
export function CreditsShellExtension({ children }: { readonly children?: ReactNode }) {
  const { t } = useI18n();
  const accounts = supabaseAuthSettings() !== undefined;
  const [state, setState] = useState<CreditsState | null>(null);

  const refresh = useCallback(() => {
    if (!accounts) return;
    void fetchCredits()
      .then((next) => {
        if (next) setState(next);
      })
      .catch(() => undefined);
  }, [accounts]);

  useEffect(() => {
    if (!accounts) return;
    refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener(CREDITS_CHANGED_EVENT, refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(CREDITS_CHANGED_EVENT, refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [accounts, refresh]);

  // A classroom the chat assistant made takes its price when it is created:
  // the run's library counter moving is the cue to read the balance again.
  const libraryRevision = useWorkbenchStore((store) => store.libraryRevision);
  useEffect(() => {
    if (libraryRevision > 0) refresh();
  }, [libraryRevision, refresh]);

  const enabled = state?.enabled === true;
  const admin = state?.enabled === true && state.admin;
  const total = state?.enabled ? state.balance.total : 0;
  const navLabel = t('credits.navLabel');
  const summary = t('credits.summary', { count: total });
  // The renewal reminder: mobile money cannot renew a plan by itself.
  const plan = state?.enabled ? state.plan : null;
  const planNote = plan?.current?.renewable
    ? t('credits.store.endsSoonShort', { count: daysUntil(plan.current.endsAt) })
    : plan?.ended && Date.now() - Date.parse(plan.ended.endedAt) < 14 * 24 * 60 * 60 * 1000
      ? t('credits.store.endedShort')
      : null;

  const loading = accounts && state === null;
  const value = useMemo<WorkbenchShellExtensions>(
    () =>
      loading
        ? // A link straight to a credits page waits for the balance to load.
          { pendingViews: [WORKSPACE_CREDITS_VIEW, WORKSPACE_CREDITS_ADMIN_VIEW] }
        : enabled
          ? {
              navItems: [
                {
                  id: WORKSPACE_CREDITS_VIEW,
                  label: navLabel,
                  icon: Coins,
                  render: () => <WorkspaceCreditsPage />,
                },
                ...(admin
                  ? [
                      {
                        id: WORKSPACE_CREDITS_ADMIN_VIEW,
                        label: 'Credits admin',
                        icon: ShieldCheck,
                        render: () => <WorkspaceCreditsAdminPage />,
                      },
                    ]
                  : []),
              ],
              accountSummary: (
                <span data-testid="credits-summary" className="tabular-nums">
                  {summary}
                  {planNote && (
                    <span data-testid="credits-plan-note" className="text-[#c9a30f]">
                      {' · '}
                      {planNote}
                    </span>
                  )}
                </span>
              ),
            }
          : {},
    [loading, enabled, admin, navLabel, summary, planNote],
  );
  const context = useMemo(() => ({ state, refresh }), [state, refresh]);

  if (!accounts) return <>{children}</>;
  return (
    <CreditsContext.Provider value={context}>
      <WorkbenchShellExtensionsProvider value={value}>{children}</WorkbenchShellExtensionsProvider>
    </CreditsContext.Provider>
  );
}
