'use client';

import { useMemo, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';

import { useI18n } from '@/lib/hooks/use-i18n';
import {
  WorkbenchShellExtensionsProvider,
  type WorkbenchShellExtensions,
} from '@/lib/workbench/shell-extensions';

import { WORKSPACE_VISUALISE_VIEW, WorkspaceVisualisePage } from './workspace-visualise-page';

/**
 * Visualise in the workspace rail: one destination, after My courses and the
 * knowledge base, that opens its page in the main area. Added through the
 * shell's host slots (`lib/workbench/shell-extensions.tsx`), so the shell
 * itself stays as upstream ships it.
 */
export function VisualiseShellExtension({ children }: { readonly children?: ReactNode }) {
  const { t } = useI18n();
  const label = t('visualise.navLabel');
  const value = useMemo<WorkbenchShellExtensions>(
    () => ({
      navItems: [
        {
          id: WORKSPACE_VISUALISE_VIEW,
          label,
          icon: Sparkles,
          render: () => <WorkspaceVisualisePage />,
        },
      ],
    }),
    [label],
  );
  return (
    <WorkbenchShellExtensionsProvider value={value}>{children}</WorkbenchShellExtensionsProvider>
  );
}
