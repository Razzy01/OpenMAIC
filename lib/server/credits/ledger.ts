/**
 * Studyzi credits: every operation on an owner's balance, as SQL on a
 * `Queryable` the caller provides. The schema is `lib/persistence/credits.ts`.
 *
 * Functions whose name ends in `In` must run inside a transaction: they take
 * the owner's credit lock (a transaction-level advisory lock), so two requests
 * of one owner -- two clicks, two tabs, a request and the reconciler -- change
 * that owner's credits one after the other, and a balance is never spent
 * twice. The lock is released when the caller's transaction ends.
 *
 * The balance is what is left of the owner's unexpired grants. A hold takes its
 * amount out of those grants (plan credits first, then the grants that expire
 * soonest) and remembers where it took it from, so releasing it puts every
 * credit back exactly where it came from.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '@openmaic/storage/document/pg';

/** What an action is called in prices and holds. */
export const CREDIT_ACTIONS = ['classroom', 'visualise-video', 'visualise-lesson'] as const;
export type CreditAction = (typeof CREDIT_ACTIONS)[number];

/** The work a hold pays for, so a reconciler can find out how it ended. */
export type CreditSubjectKind =
  | 'generation-run'
  | 'visualise-video'
  | 'visualise-lesson'
  | 'agent-stage';

export type CreditPocket = 'plan' | 'topup';
export type CreditSource = 'starter' | 'bonus' | 'purchase' | 'plan' | 'admin';

/** Settings an admin edits, with the value used while none is saved. */
export const CREDIT_SETTING_DEFAULTS = {
  /** Credits a new account receives once, the first time its credits are read. */
  starterCredits: 0,
  /** How long top-up credits (bought, gifted, adjusted) stay spendable. */
  topupValidDays: 365,
  /** Most pages the assistant may make in one classroom; 0: no limit. */
  maxPagesPerClassroom: 0,
} as const;
export type CreditSettingKey = keyof typeof CREDIT_SETTING_DEFAULTS;
export type CreditSettings = { [K in CreditSettingKey]: number };

interface Allocation {
  grantId: string;
  amount: number;
}

/** Take the owner's credit lock for the rest of the transaction. */
export async function lockOwnerCreditsIn(tx: Queryable, ownerId: string): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `studyzi-credits:${ownerId}`,
  ]);
}

function int(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

// ---- Prices and settings ----------------------------------------------------

/** What an action costs now. An action without a saved price is free. */
export async function priceOf(queryable: Queryable, action: CreditAction): Promise<number> {
  const { rows } = await queryable.query<{ credits: number }>(
    'SELECT credits FROM credit_prices WHERE action = $1',
    [action],
  );
  return rows.length ? int(rows[0].credits) : 0;
}

/** Every action with its current price (0 for the ones never priced). */
export async function listPrices(queryable: Queryable): Promise<Record<CreditAction, number>> {
  const { rows } = await queryable.query<{ action: string; credits: number }>(
    'SELECT action, credits FROM credit_prices',
  );
  const prices = Object.fromEntries(CREDIT_ACTIONS.map((action) => [action, 0])) as Record<
    CreditAction,
    number
  >;
  for (const row of rows) {
    if ((CREDIT_ACTIONS as readonly string[]).includes(row.action)) {
      prices[row.action as CreditAction] = int(row.credits);
    }
  }
  return prices;
}

export async function setPrice(
  queryable: Queryable,
  action: CreditAction,
  credits: number,
  actor: string,
): Promise<void> {
  if (!Number.isInteger(credits) || credits < 0 || credits > 100_000) {
    throw new RangeError('A price is a whole number of credits from 0 to 100000');
  }
  await queryable.query(
    `INSERT INTO credit_prices (action, credits, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (action) DO UPDATE
       SET credits = EXCLUDED.credits, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [action, credits, actor],
  );
}

export async function readSettings(queryable: Queryable): Promise<CreditSettings> {
  const { rows } = await queryable.query<{ key: string; value: unknown }>(
    'SELECT key, value FROM credit_settings',
  );
  const settings: CreditSettings = { ...CREDIT_SETTING_DEFAULTS };
  for (const row of rows) {
    if (row.key in CREDIT_SETTING_DEFAULTS && typeof row.value === 'number') {
      settings[row.key as CreditSettingKey] = int(row.value);
    }
  }
  return settings;
}

export async function writeSetting(
  queryable: Queryable,
  key: CreditSettingKey,
  value: number,
  actor: string,
): Promise<void> {
  const min = key === 'topupValidDays' ? 1 : 0;
  if (!Number.isInteger(value) || value < min || value > 100_000) {
    throw new RangeError(`${key} must be a whole number from ${min} to 100000`);
  }
  await queryable.query(
    `INSERT INTO credit_settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [key, JSON.stringify(value), actor],
  );
}

// ---- Balance ----------------------------------------------------------------

export interface CreditBalance {
  /** Everything spendable now. */
  total: number;
  /** The part that is this period's plan allowance. */
  plan: number;
  /** The part bought, gifted or adjusted. */
  topup: number;
  /** When the next top-up credits run out, if any do. */
  nextExpiry: string | null;
  /** Credits set aside for work still in progress. */
  held: number;
}

export async function readBalance(queryable: Queryable, ownerId: string): Promise<CreditBalance> {
  const { rows } = await queryable.query<{
    plan: string | number | null;
    topup: string | number | null;
    next_expiry: Date | string | null;
  }>(
    `SELECT
       COALESCE(SUM(remaining) FILTER (WHERE pocket = 'plan'), 0)  AS plan,
       COALESCE(SUM(remaining) FILTER (WHERE pocket = 'topup'), 0) AS topup,
       MIN(expires_at) FILTER (WHERE pocket = 'topup')             AS next_expiry
     FROM credit_grants
     WHERE owner_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now())`,
    [ownerId],
  );
  const held = await queryable.query<{ held: string | number | null }>(
    `SELECT COALESCE(SUM(amount), 0) AS held FROM credit_holds
     WHERE owner_id = $1 AND status = 'held'`,
    [ownerId],
  );
  const plan = int(rows[0]?.plan);
  const topup = int(rows[0]?.topup);
  const expiry = rows[0]?.next_expiry;
  return {
    total: plan + topup,
    plan,
    topup,
    nextExpiry: expiry ? new Date(expiry).toISOString() : null,
    held: int(held.rows[0]?.held),
  };
}

// ---- Grants -----------------------------------------------------------------

export interface GrantInput {
  ownerId: string;
  pocket: CreditPocket;
  source: CreditSource;
  /** Unique per owner: the same reference is never granted twice. */
  sourceRef: string;
  amount: number;
  /** null: never expires. */
  expiresAt: Date | null;
  note?: string;
  actor: string;
}

/**
 * Give an owner credits. Answers the new grant's id, or null when this
 * `sourceRef` was already granted to the owner (nothing changes then).
 */
export async function grantCreditsIn(tx: Queryable, input: GrantInput): Promise<string | null> {
  if (!Number.isInteger(input.amount) || input.amount <= 0 || input.amount > 1_000_000) {
    throw new RangeError('A grant is a whole number of credits above 0');
  }
  await lockOwnerCreditsIn(tx, input.ownerId);
  const id = `grant_${randomUUID()}`;
  const inserted = await tx.query<{ id: string }>(
    `INSERT INTO credit_grants
       (id, owner_id, pocket, source, source_ref, amount, remaining, note, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8)
     ON CONFLICT (owner_id, source_ref) DO NOTHING
     RETURNING id`,
    [
      id,
      input.ownerId,
      input.pocket,
      input.source,
      input.sourceRef,
      input.amount,
      input.note ?? null,
      input.expiresAt,
    ],
  );
  if (!inserted.rows.length) return null;
  await tx.query(
    `INSERT INTO credit_ledger (owner_id, entry, delta, grant_id, note, actor)
     VALUES ($1, 'grant', $2, $3, $4, $5)`,
    [input.ownerId, input.amount, id, input.note ?? input.source, input.actor],
  );
  return id;
}

export function topupExpiry(validDays: number, now: Date = new Date()): Date {
  return new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000);
}

/**
 * Make sure the owner has a credit account. The first call for an owner
 * creates it and grants the starter credits configured at that moment, in the
 * same transaction; every later call does nothing. Answers whether this call
 * created the account.
 */
export async function openAccountIn(
  tx: Queryable,
  ownerId: string,
  settings: CreditSettings,
): Promise<boolean> {
  await lockOwnerCreditsIn(tx, ownerId);
  const created = await tx.query(
    `INSERT INTO credit_accounts (owner_id) VALUES ($1)
     ON CONFLICT (owner_id) DO NOTHING RETURNING owner_id`,
    [ownerId],
  );
  if (!created.rows.length) return false;
  if (settings.starterCredits > 0) {
    await grantCreditsIn(tx, {
      ownerId,
      pocket: 'topup',
      source: 'starter',
      sourceRef: 'starter',
      amount: settings.starterCredits,
      expiresAt: topupExpiry(settings.topupValidDays),
      note: 'Welcome credits',
      actor: 'system',
    });
  }
  return true;
}

// ---- Holds ------------------------------------------------------------------

export interface HoldInput {
  /** Stable for the work: holding the same id again answers the first hold. */
  holdId: string;
  ownerId: string;
  action: CreditAction;
  subjectKind: CreditSubjectKind;
  subjectId: string;
}

export type HoldResult =
  | { ok: true; holdId: string | null; amount: number }
  | { ok: false; needed: number; balance: number };

/**
 * Set aside what `action` costs now. A free action holds nothing and answers
 * `holdId: null`. Not enough credits answers `ok: false` and changes nothing.
 */
export async function holdCreditsIn(tx: Queryable, input: HoldInput): Promise<HoldResult> {
  await lockOwnerCreditsIn(tx, input.ownerId);
  const existing = await tx.query<{ amount: number; status: string }>(
    'SELECT amount, status FROM credit_holds WHERE id = $1 AND owner_id = $2',
    [input.holdId, input.ownerId],
  );
  if (existing.rows.length) {
    return { ok: true, holdId: input.holdId, amount: int(existing.rows[0].amount) };
  }

  const price = await priceOf(tx, input.action);
  if (price <= 0) return { ok: true, holdId: null, amount: 0 };

  const { rows: grants } = await tx.query<{ id: string; remaining: number }>(
    `SELECT id, remaining FROM credit_grants
     WHERE owner_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now())
     ORDER BY (pocket = 'plan') DESC, expires_at ASC NULLS LAST, created_at ASC, id ASC
     FOR UPDATE`,
    [input.ownerId],
  );
  const balance = grants.reduce((sum, grant) => sum + int(grant.remaining), 0);
  if (balance < price) return { ok: false, needed: price, balance };

  const allocations: Allocation[] = [];
  let left = price;
  for (const grant of grants) {
    if (left === 0) break;
    const take = Math.min(left, int(grant.remaining));
    if (take <= 0) continue;
    allocations.push({ grantId: grant.id, amount: take });
    left -= take;
  }
  for (const allocation of allocations) {
    await tx.query('UPDATE credit_grants SET remaining = remaining - $2 WHERE id = $1', [
      allocation.grantId,
      allocation.amount,
    ]);
  }
  await tx.query(
    `INSERT INTO credit_holds
       (id, owner_id, action, amount, allocations, status, subject_kind, subject_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'held', $6, $7)`,
    [
      input.holdId,
      input.ownerId,
      input.action,
      price,
      JSON.stringify(allocations),
      input.subjectKind,
      input.subjectId,
    ],
  );
  await tx.query(
    `INSERT INTO credit_ledger (owner_id, entry, delta, hold_id, action, actor)
     VALUES ($1, 'hold', $2, $3, $4, 'system')`,
    [input.ownerId, -price, input.holdId, input.action],
  );
  return { ok: true, holdId: input.holdId, amount: price };
}

export type SettleOutcome = 'captured' | 'released';

/**
 * End a hold: `captured` keeps the credits spent, `released` gives every one
 * back to the grant it came from. Only a hold still `held` changes; answers
 * whether this call settled it (false: unknown, or settled before).
 */
export async function settleHoldIn(
  tx: Queryable,
  holdId: string,
  outcome: SettleOutcome,
  note?: string,
): Promise<boolean> {
  const owner = await tx.query<{ owner_id: string }>(
    'SELECT owner_id FROM credit_holds WHERE id = $1',
    [holdId],
  );
  if (!owner.rows.length) return false;
  const ownerId = owner.rows[0].owner_id;
  await lockOwnerCreditsIn(tx, ownerId);

  const { rows } = await tx.query<{
    amount: number;
    action: string;
    allocations: Allocation[] | string;
  }>(
    `SELECT amount, action, allocations FROM credit_holds
     WHERE id = $1 AND status = 'held' FOR UPDATE`,
    [holdId],
  );
  if (!rows.length) return false;
  const hold = rows[0];

  if (outcome === 'released') {
    const allocations: Allocation[] =
      typeof hold.allocations === 'string' ? JSON.parse(hold.allocations) : hold.allocations;
    for (const allocation of allocations) {
      // LEAST: a grant never holds more than it was given, whatever happened.
      await tx.query(
        'UPDATE credit_grants SET remaining = LEAST(amount, remaining + $2) WHERE id = $1',
        [allocation.grantId, allocation.amount],
      );
    }
  }
  await tx.query(`UPDATE credit_holds SET status = $2, settled_at = now() WHERE id = $1`, [
    holdId,
    outcome,
  ]);
  await tx.query(
    `INSERT INTO credit_ledger (owner_id, entry, delta, hold_id, action, note, actor)
     VALUES ($1, $2, $3, $4, $5, $6, 'system')`,
    [
      ownerId,
      outcome === 'captured' ? 'capture' : 'release',
      outcome === 'captured' ? 0 : int(hold.amount),
      holdId,
      hold.action,
      note ?? null,
    ],
  );
  return true;
}

// ---- Bonus codes ------------------------------------------------------------

/** Codes are matched without regard to case or surrounding spaces. */
export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;

export type RedeemResult =
  | { ok: true; credits: number; expiresAt: string | null }
  | { ok: false; reason: 'unknown' | 'expired' | 'used-up' | 'already-redeemed' };

export async function redeemCodeIn(
  tx: Queryable,
  ownerId: string,
  rawCode: string,
  settings: CreditSettings,
): Promise<RedeemResult> {
  const code = normalizeCode(rawCode);
  if (!CODE_PATTERN.test(code)) return { ok: false, reason: 'unknown' };
  await lockOwnerCreditsIn(tx, ownerId);

  const { rows } = await tx.query<{
    credits: number;
    valid_days: number | null;
    expired: boolean;
    max_uses: number | null;
    uses: number;
    active: boolean;
  }>(
    `SELECT credits, valid_days, max_uses, uses, active,
            (expires_at IS NOT NULL AND expires_at <= now()) AS expired
     FROM credit_codes WHERE code = $1 FOR UPDATE`,
    [code],
  );
  const found = rows[0];
  if (!found || !found.active) return { ok: false, reason: 'unknown' };
  if (found.expired) return { ok: false, reason: 'expired' };

  const already = await tx.query(
    'SELECT 1 FROM credit_code_redemptions WHERE code = $1 AND owner_id = $2',
    [code, ownerId],
  );
  if (already.rows.length) return { ok: false, reason: 'already-redeemed' };
  if (found.max_uses !== null && int(found.uses) >= int(found.max_uses)) {
    return { ok: false, reason: 'used-up' };
  }

  const credits = int(found.credits);
  const expiresAt = topupExpiry(found.valid_days ?? settings.topupValidDays);
  const grantId = await grantCreditsIn(tx, {
    ownerId,
    pocket: 'topup',
    source: 'bonus',
    sourceRef: `code:${code}`,
    amount: credits,
    expiresAt,
    note: `Bonus code ${code}`,
    actor: ownerId,
  });
  if (!grantId) return { ok: false, reason: 'already-redeemed' };
  await tx.query(
    'INSERT INTO credit_code_redemptions (code, owner_id, grant_id) VALUES ($1, $2, $3)',
    [code, ownerId, grantId],
  );
  await tx.query('UPDATE credit_codes SET uses = uses + 1 WHERE code = $1', [code]);
  return { ok: true, credits, expiresAt: expiresAt.toISOString() };
}

// ---- History ----------------------------------------------------------------

export interface CreditHistoryEntry {
  id: string;
  entry: 'grant' | 'hold' | 'release' | 'adjust';
  delta: number;
  action: string | null;
  /** For a grant: where it came from, and the bonus code if it was one. */
  source: CreditSource | null;
  code: string | null;
  note: string | null;
  at: string;
  /** A use whose work is still going: it may still be refunded. */
  pending: boolean;
  /** The classroom a use was for, when it is known. */
  subject: string | null;
}

async function relationExists(queryable: Queryable, name: string): Promise<boolean> {
  const { rows } = await queryable.query<{ found: string | null }>(
    'SELECT to_regclass($1)::text AS found',
    [name],
  );
  return !!rows[0]?.found;
}

/**
 * Classroom names for history rows, by hold subject. The document and run
 * tables belong to other stores; without them there are simply no names.
 */
async function classroomNames(
  queryable: Queryable,
  subjects: { kind: string; id: string }[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!subjects.length || !(await relationExists(queryable, 'document_stages'))) return names;
  const stageIds = subjects.filter((s) => s.kind === 'agent-stage').map((s) => s.id);
  const runIds = subjects.filter((s) => s.kind === 'generation-run').map((s) => s.id);
  if (stageIds.length) {
    const { rows } = await queryable.query<{ id: string; name: string }>(
      'SELECT id, name FROM document_stages WHERE id = ANY($1::text[])',
      [stageIds],
    );
    for (const row of rows) names.set(`agent-stage:${row.id}`, row.name);
  }
  if (runIds.length && (await relationExists(queryable, 'generation_runs'))) {
    const { rows } = await queryable.query<{ id: string; name: string }>(
      `SELECT r.id, s.name FROM generation_runs r JOIN document_stages s ON s.id = r.stage_id
       WHERE r.id = ANY($1::text[])`,
      [runIds],
    );
    for (const row of rows) names.set(`generation-run:${row.id}`, row.name);
  }
  return names;
}

/**
 * The owner's recent balance changes, newest first. Captures are left out:
 * they change nothing the student sees (the hold already took the credits).
 */
export async function readHistory(
  queryable: Queryable,
  ownerId: string,
  limit = 50,
): Promise<CreditHistoryEntry[]> {
  const { rows } = await queryable.query<{
    id: string | number;
    entry: CreditHistoryEntry['entry'];
    delta: number;
    action: string | null;
    note: string | null;
    source: CreditSource | null;
    source_ref: string | null;
    created_at: Date | string;
    hold_status: string | null;
    subject_kind: string | null;
    subject_id: string | null;
  }>(
    `SELECT l.id, l.entry, l.delta, l.action, l.note, g.source, g.source_ref, l.created_at,
            h.status AS hold_status, h.subject_kind, h.subject_id
     FROM credit_ledger l
       LEFT JOIN credit_grants g ON g.id = l.grant_id
       LEFT JOIN credit_holds h ON h.id = l.hold_id
     WHERE l.owner_id = $1 AND l.entry <> 'capture'
     ORDER BY l.id DESC LIMIT $2`,
    [ownerId, Math.max(1, Math.min(200, limit))],
  );
  const names = await classroomNames(
    queryable,
    rows.flatMap((row) =>
      row.subject_kind && row.subject_id ? [{ kind: row.subject_kind, id: row.subject_id }] : [],
    ),
  ).catch(() => new Map<string, string>());
  return rows.map((row) => ({
    id: String(row.id),
    entry: row.entry,
    delta: int(row.delta),
    action: row.action,
    source: row.source ?? null,
    code:
      row.source === 'bonus' && row.source_ref?.startsWith('code:')
        ? row.source_ref.slice(5)
        : null,
    note: row.note,
    at: new Date(row.created_at).toISOString(),
    pending: row.entry === 'hold' && row.hold_status === 'held',
    subject:
      row.subject_kind && row.subject_id
        ? (names.get(`${row.subject_kind}:${row.subject_id}`) ?? null)
        : null,
  }));
}
