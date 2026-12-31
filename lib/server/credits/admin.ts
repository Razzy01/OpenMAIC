/**
 * What the admin page does with credits: bonus codes, finding a student, and
 * adding or removing credits by hand. Prices and settings are in ./ledger.ts.
 * Every change names the admin who made it (`actor`), in the ledger or on the
 * row it changed.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '@openmaic/storage/document/pg';

import {
  CODE_PATTERN,
  grantCreditsIn,
  lockOwnerCreditsIn,
  normalizeCode,
  topupExpiry,
  type CreditSettings,
} from './ledger';

function int(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

// ---- Who an account belongs to ---------------------------------------------

export interface AccountDetails {
  email: string | null;
  name: string | null;
  level: string | null;
}

/** Copy the student's verified sign-in details onto their credit account. */
export async function recordAccountDetails(
  queryable: Queryable,
  ownerId: string,
  details: AccountDetails,
): Promise<void> {
  await queryable.query(
    `UPDATE credit_accounts
        SET email = COALESCE($2, email), display_name = COALESCE($3, display_name),
            level = COALESCE($4, level), last_seen_at = now()
      WHERE owner_id = $1`,
    [
      ownerId,
      details.email?.slice(0, 320) || null,
      details.name?.slice(0, 200) || null,
      details.level?.slice(0, 40) || null,
    ],
  );
}

// ---- Bonus codes --------------------------------------------------------------

export interface BonusCode {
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

export async function listCodes(queryable: Queryable): Promise<BonusCode[]> {
  const { rows } = await queryable.query<{
    code: string;
    credits: number;
    valid_days: number | null;
    expires_at: Date | string | null;
    max_uses: number | null;
    uses: number;
    active: boolean;
    note: string | null;
    created_at: Date | string;
  }>(
    `SELECT code, credits, valid_days, expires_at, max_uses, uses, active, note, created_at
     FROM credit_codes ORDER BY created_at DESC LIMIT 200`,
  );
  return rows.map((row) => ({
    code: row.code,
    credits: int(row.credits),
    validDays: row.valid_days === null ? null : int(row.valid_days),
    expiresAt: iso(row.expires_at),
    maxUses: row.max_uses === null ? null : int(row.max_uses),
    uses: int(row.uses),
    active: row.active,
    note: row.note,
    createdAt: iso(row.created_at)!,
  }));
}

export interface NewCode {
  code: string;
  credits: number;
  /** How long the credits it gives last; null uses the top-up setting. */
  validDays?: number | null;
  /** After this the code can no longer be redeemed; null: never. */
  expiresAt?: string | null;
  /** How many students can use it; null: any number. */
  maxUses?: number | null;
  note?: string | null;
}

export type CreateCodeResult =
  | { ok: true; code: string }
  | { ok: false; reason: 'invalid-code' | 'invalid-credits' | 'invalid-limits' | 'exists' };

function optionalPositive(value: number | null | undefined, max: number): number | null | false {
  if (value === null || value === undefined) return null;
  return Number.isInteger(value) && value > 0 && value <= max ? value : false;
}

export async function createCode(
  queryable: Queryable,
  input: NewCode,
  actor: string,
): Promise<CreateCodeResult> {
  const code = normalizeCode(input.code);
  if (!CODE_PATTERN.test(code)) return { ok: false, reason: 'invalid-code' };
  if (!Number.isInteger(input.credits) || input.credits <= 0 || input.credits > 100_000) {
    return { ok: false, reason: 'invalid-credits' };
  }
  const validDays = optionalPositive(input.validDays, 3650);
  const maxUses = optionalPositive(input.maxUses, 1_000_000);
  let expiresAt: Date | null = null;
  if (input.expiresAt) {
    expiresAt = new Date(input.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) return { ok: false, reason: 'invalid-limits' };
  }
  if (validDays === false || maxUses === false) return { ok: false, reason: 'invalid-limits' };
  const inserted = await queryable.query(
    `INSERT INTO credit_codes (code, credits, valid_days, expires_at, max_uses, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (code) DO NOTHING RETURNING code`,
    [code, input.credits, validDays, expiresAt, maxUses, input.note?.slice(0, 200) || null, actor],
  );
  return inserted.rows.length ? { ok: true, code } : { ok: false, reason: 'exists' };
}

/** Switch a code on or off. Answers whether the code exists. */
export async function setCodeActive(
  queryable: Queryable,
  rawCode: string,
  active: boolean,
): Promise<boolean> {
  const { rows } = await queryable.query(
    'UPDATE credit_codes SET active = $2 WHERE code = $1 RETURNING code',
    [normalizeCode(rawCode), active],
  );
  return rows.length > 0;
}

// ---- Students -------------------------------------------------------------------

export interface StudentSummary {
  ownerId: string;
  email: string | null;
  name: string | null;
  level: string | null;
  balance: number;
  joinedAt: string;
  lastSeenAt: string | null;
}

const STUDENT_COLUMNS = `
  a.owner_id, a.email, a.display_name, a.level, a.created_at, a.last_seen_at,
  COALESCE((SELECT SUM(g.remaining) FROM credit_grants g
            WHERE g.owner_id = a.owner_id AND g.remaining > 0
              AND (g.expires_at IS NULL OR g.expires_at > now())), 0) AS balance`;

type StudentRow = {
  owner_id: string;
  email: string | null;
  display_name: string | null;
  level: string | null;
  created_at: Date | string;
  last_seen_at: Date | string | null;
  balance: string | number;
};

function student(row: StudentRow): StudentSummary {
  return {
    ownerId: row.owner_id,
    email: row.email,
    name: row.display_name,
    level: row.level,
    balance: int(row.balance),
    joinedAt: iso(row.created_at)!,
    lastSeenAt: iso(row.last_seen_at),
  };
}

/** Students whose email or name contains `query`; the most recent when it is empty. */
export async function searchStudents(
  queryable: Queryable,
  query: string,
  limit = 25,
): Promise<StudentSummary[]> {
  const wanted = query.trim().toLowerCase().slice(0, 100);
  const pattern = `%${wanted.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { rows } = await queryable.query<StudentRow>(
    wanted
      ? `SELECT ${STUDENT_COLUMNS} FROM credit_accounts a
         WHERE lower(a.email) LIKE $1 OR lower(a.display_name) LIKE $1
         ORDER BY a.last_seen_at DESC NULLS LAST LIMIT $2`
      : `SELECT ${STUDENT_COLUMNS} FROM credit_accounts a
         ORDER BY a.last_seen_at DESC NULLS LAST LIMIT $1`,
    wanted ? [pattern, Math.min(100, limit)] : [Math.min(100, limit)],
  );
  return rows.map(student);
}

export async function readStudent(
  queryable: Queryable,
  ownerId: string,
): Promise<StudentSummary | null> {
  const { rows } = await queryable.query<StudentRow>(
    `SELECT ${STUDENT_COLUMNS} FROM credit_accounts a WHERE a.owner_id = $1`,
    [ownerId],
  );
  return rows.length ? student(rows[0]) : null;
}

// ---- Adjustments ----------------------------------------------------------------

export type AdjustResult =
  | { ok: true; balance: number }
  | {
      ok: false;
      reason: 'invalid-amount' | 'no-reason' | 'unknown-student' | 'not-enough';
      balance?: number;
    };

/**
 * Add credits to a student (`amount > 0`, as top-up credits that last the
 * top-up period) or take them away (`amount < 0`, from the credits they would
 * spend next). Taking more than the student has is refused. `reason` is shown
 * in the student's history and kept in the ledger with the admin's id.
 */
export async function adjustCreditsIn(
  tx: Queryable,
  input: { ownerId: string; amount: number; reason: string; actor: string },
  settings: CreditSettings,
): Promise<AdjustResult> {
  const reason = input.reason.trim().slice(0, 200);
  if (!Number.isInteger(input.amount) || input.amount === 0 || Math.abs(input.amount) > 100_000) {
    return { ok: false, reason: 'invalid-amount' };
  }
  if (!reason) return { ok: false, reason: 'no-reason' };
  await lockOwnerCreditsIn(tx, input.ownerId);
  const known = await tx.query('SELECT 1 FROM credit_accounts WHERE owner_id = $1', [
    input.ownerId,
  ]);
  if (!known.rows.length) return { ok: false, reason: 'unknown-student' };

  if (input.amount > 0) {
    await grantCreditsIn(tx, {
      ownerId: input.ownerId,
      pocket: 'topup',
      source: 'admin',
      sourceRef: `admin:${randomUUID()}`,
      amount: input.amount,
      expiresAt: topupExpiry(settings.topupValidDays),
      note: reason,
      actor: input.actor,
    });
  } else {
    const take = -input.amount;
    const { rows: grants } = await tx.query<{ id: string; remaining: number }>(
      `SELECT id, remaining FROM credit_grants
       WHERE owner_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now())
       ORDER BY (pocket = 'plan') DESC, expires_at ASC NULLS LAST, created_at ASC, id ASC
       FOR UPDATE`,
      [input.ownerId],
    );
    const balance = grants.reduce((sum, grant) => sum + int(grant.remaining), 0);
    if (balance < take) return { ok: false, reason: 'not-enough', balance };
    let left = take;
    for (const grant of grants) {
      if (left === 0) break;
      const amount = Math.min(left, int(grant.remaining));
      await tx.query('UPDATE credit_grants SET remaining = remaining - $2 WHERE id = $1', [
        grant.id,
        amount,
      ]);
      left -= amount;
    }
    await tx.query(
      `INSERT INTO credit_ledger (owner_id, entry, delta, note, actor)
       VALUES ($1, 'adjust', $2, $3, $4)`,
      [input.ownerId, -take, reason, input.actor],
    );
  }
  const { rows } = await tx.query<{ balance: string | number }>(
    `SELECT COALESCE(SUM(remaining), 0) AS balance FROM credit_grants
     WHERE owner_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now())`,
    [input.ownerId],
  );
  return { ok: true, balance: int(rows[0]?.balance) };
}
