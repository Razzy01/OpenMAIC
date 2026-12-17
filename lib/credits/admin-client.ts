/**
 * The admin page's calls (`/api/admin/credits/**`). Each answers the parsed
 * body, or throws an Error carrying the route's message.
 */
import type { CreditAction, CreditBalance, CreditHistoryEntry } from './client';

export interface AdminCreditSettings {
  starterCredits: number;
  topupValidDays: number;
  maxPagesPerClassroom: number;
}

export interface AdminBonusCode {
  code: string;
  credits: number;
  validDays: number | null;
  expiresAt: string | null;
  maxUses: number | null;
  uses: number;
  active: boolean;
  note: string | null;
  createdAt: string;
}

export interface AdminCreditState {
  prices: Record<CreditAction, number>;
  settings: AdminCreditSettings;
  codes: AdminBonusCode[];
}

export interface AdminStudent {
  ownerId: string;
  email: string | null;
  name: string | null;
  level: string | null;
  balance: number;
  joinedAt: string;
  lastSeenAt: string | null;
}

export interface AdminStudentDetail {
  student: AdminStudent;
  balance: CreditBalance;
  history: CreditHistoryEntry[];
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const body = (await response.json().catch(() => null)) as ({ error?: unknown } & T) | null;
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.error === 'string' ? body.error : `Request failed (HTTP ${response.status})`,
    );
  }
  return body;
}

export const adminCredits = {
  state: () => call<AdminCreditState>('/api/admin/credits'),

  save: (changes: {
    prices?: Partial<Record<CreditAction, number>>;
    settings?: Partial<AdminCreditSettings>;
  }) =>
    call<AdminCreditState>('/api/admin/credits', {
      method: 'PUT',
      body: JSON.stringify(changes),
    }),

  createCode: (code: {
    code: string;
    credits: number;
    maxUses: number | null;
    expiresAt: string | null;
    validDays: number | null;
    note: string | null;
  }) =>
    call<{ codes: AdminBonusCode[] }>('/api/admin/credits/codes', {
      method: 'POST',
      body: JSON.stringify(code),
    }),

  setCodeActive: (code: string, active: boolean) =>
    call<{ codes: AdminBonusCode[] }>('/api/admin/credits/codes', {
      method: 'PATCH',
      body: JSON.stringify({ code, active }),
    }),

  students: (q: string) =>
    call<{ students: AdminStudent[] }>(`/api/admin/credits/students?q=${encodeURIComponent(q)}`),

  student: (ownerId: string) =>
    call<AdminStudentDetail>(`/api/admin/credits/students/${encodeURIComponent(ownerId)}`),

  adjust: (ownerId: string, amount: number, reason: string) =>
    call<{ balance: CreditBalance; history: CreditHistoryEntry[] }>(
      `/api/admin/credits/students/${encodeURIComponent(ownerId)}`,
      { method: 'POST', body: JSON.stringify({ amount, reason }) },
    ),
};
