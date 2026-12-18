/**
 * The admin credit routes' gate: only an owner with the admin role gets
 * through, and nobody does while credits are off. The database is never
 * touched for a refused request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ roles: new Set<string>(), enabled: true, opened: 0 }));

vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: async (
    _req: unknown,
    handler: (principal: unknown, headers: Headers) => Promise<Response>,
  ) =>
    handler(
      { ownerId: 'supabase:someone', kind: 'user', roles: state.roles, assurance: 'verified' },
      new Headers(),
    ),
}));

vi.mock('@/lib/server/credits/store', () => ({
  isCreditsEnabled: () => state.enabled,
  creditDatabase: async () => {
    state.opened += 1;
    return { pool: {}, transaction: async () => undefined };
  },
}));

import { withCreditAdmin } from '@/lib/server/credits/admin-route';

const request = () => new Request('http://localhost/api/admin/credits');
const ok = async () => new Response('ok');

describe('withCreditAdmin', () => {
  beforeEach(() => {
    state.roles = new Set();
    state.enabled = true;
    state.opened = 0;
  });

  it('refuses a student without the admin role', async () => {
    const response = await withCreditAdmin(request(), ok);
    expect(response.status).toBe(403);
    expect((await response.json()).errorCode).toBe('ADMIN_ONLY');
    expect(state.opened).toBe(0);
  });

  it('refuses everyone while credits are off', async () => {
    state.roles = new Set(['admin']);
    state.enabled = false;
    expect((await withCreditAdmin(request(), ok)).status).toBe(409);
    expect(state.opened).toBe(0);
  });

  it('lets an admin through, naming them as the actor', async () => {
    state.roles = new Set(['admin']);
    let actor = '';
    const response = await withCreditAdmin(request(), async (context) => {
      actor = context.actor;
      return new Response('ok');
    });
    expect(response.status).toBe(200);
    expect(actor).toBe('supabase:someone');
  });
});
