/**
 * Admin: what credits cost and the settings around them.
 *
 * GET  -> `{ prices, settings, codes }`.
 * PUT  `{ prices?: { [action]: credits }, settings?: { [key]: number } }` saves
 *      the values given, all or nothing, and answers the new state.
 *
 * A changed price applies to work started after it; holds already taken keep
 * the price they were taken at.
 */
import type { NextRequest } from 'next/server';

import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { listCodes } from '@/lib/server/credits/admin';
import { jsonBody, withCreditAdmin } from '@/lib/server/credits/admin-route';
import {
  CREDIT_ACTIONS,
  CREDIT_SETTING_DEFAULTS,
  listPrices,
  readSettings,
  setPrice,
  writeSetting,
  type CreditAction,
  type CreditSettingKey,
} from '@/lib/server/credits/ledger';
import type { CreditDatabase } from '@/lib/server/credits/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function state(db: CreditDatabase) {
  const [prices, settings, codes] = await Promise.all([
    listPrices(db.pool),
    readSettings(db.pool),
    listCodes(db.pool),
  ]);
  return { prices, settings, codes };
}

export async function GET(req: NextRequest) {
  return withCreditAdmin(req, async ({ db }, headers) =>
    ownerJson({ success: true, ...(await state(db)) }, 200, headers),
  );
}

export async function PUT(req: NextRequest) {
  return withCreditAdmin(req, async ({ db, actor }, headers) => {
    const body = await jsonBody(req);
    const prices = body?.prices && typeof body.prices === 'object' ? body.prices : {};
    const settings = body?.settings && typeof body.settings === 'object' ? body.settings : {};
    const priceChanges: [CreditAction, number][] = [];
    for (const [action, value] of Object.entries(prices as Record<string, unknown>)) {
      if (!(CREDIT_ACTIONS as readonly string[]).includes(action)) {
        return ownerApiError('INVALID_REQUEST', 400, `Unknown action: ${action}`, headers);
      }
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100_000) {
        return ownerApiError(
          'INVALID_REQUEST',
          400,
          'A price is a whole number of credits from 0 to 100000',
          headers,
        );
      }
      priceChanges.push([action as CreditAction, value]);
    }
    const settingChanges: [CreditSettingKey, number][] = [];
    for (const [key, value] of Object.entries(settings as Record<string, unknown>)) {
      if (!(key in CREDIT_SETTING_DEFAULTS)) {
        return ownerApiError('INVALID_REQUEST', 400, `Unknown setting: ${key}`, headers);
      }
      const min = key === 'topupValidDays' ? 1 : 0;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > 100_000) {
        return ownerApiError(
          'INVALID_REQUEST',
          400,
          `${key} must be a whole number from ${min} to 100000`,
          headers,
        );
      }
      settingChanges.push([key as CreditSettingKey, value]);
    }
    await db.transaction(async (tx) => {
      for (const [action, value] of priceChanges) await setPrice(tx, action, value, actor);
      for (const [key, value] of settingChanges) await writeSetting(tx, key, value, actor);
    });
    return ownerJson({ success: true, ...(await state(db)) }, 200, headers);
  });
}
