'use client';

import { createContext, useContext } from 'react';

import type { CreditsState } from '@/lib/credits/client';

export interface CreditsContextValue {
  /** null until the first answer (and always while accounts are off). */
  readonly state: CreditsState | null;
  readonly refresh: () => void;
}

export const CreditsContext = createContext<CreditsContextValue>({
  state: null,
  refresh: () => {},
});

/** The signed-in student's credits, as `CreditsShellExtension` last read them. */
export function useCredits(): CreditsContextValue {
  return useContext(CreditsContext);
}
