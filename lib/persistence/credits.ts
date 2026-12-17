/**
 * The tables behind Studyzi credits; the logic lives in `lib/server/credits/`.
 * This module only owns the schema.
 *
 * - `credit_accounts`: one row per owner, written the first time the owner's
 *   credits are read. Its existence is what makes the starter credits a
 *   one-time gift: they are granted in the same transaction that inserts it.
 * - `credit_grants`: every amount of credit an owner received, with what is
 *   left of it. `pocket` is `plan` (a subscription period's allowance, spent
 *   first) or `topup` (bought, gifted or adjusted). `source_ref` is unique per
 *   owner, so a payment, a bonus code or the starter gift can never be granted
 *   twice. The balance is the sum of `remaining` over unexpired grants.
 * - `credit_holds`: credits set aside for one piece of work (a classroom run,
 *   a video), taken from grants as recorded in `allocations`. A hold ends
 *   `captured` (the work was delivered) or `released` (it was not, and every
 *   allocation went back to its grant). `subject_kind` / `subject_id` name the
 *   work, so a reconciler can settle holds whose request never came back.
 * - `credit_ledger`: append-only, one row per change: grant, hold, capture,
 *   release, adjust. `delta` is the change to the spendable balance (a capture
 *   moves nothing: the hold already did). Never updated or deleted.
 * - `credit_prices`: what each action costs. An action with no row is free.
 * - `credit_settings`: small named values (the starter amount, how long
 *   top-up credits last), edited by an admin.
 * - `credit_codes` / `credit_code_redemptions`: bonus codes and who used them,
 *   at most once per owner.
 *
 * Version 2 adds who the account belongs to (`email`, `display_name`,
 * `level`), copied from the student's verified sign-in each time their credits
 * are read, and `last_seen_at`, so an admin can find a student by email.
 */
import type { Queryable } from '@openmaic/storage/document/pg';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';

export const CREDIT_MIGRATIONS: SchemaMigrationSet = {
  store: 'studyzi-credits',
  migrations: [
    {
      version: 1,
      name: 'baseline',
      transaction: false,
      up: `
CREATE TABLE IF NOT EXISTS credit_accounts (
  owner_id    TEXT PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS credit_grants (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL,
  pocket      TEXT NOT NULL,
  source      TEXT NOT NULL,
  source_ref  TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  remaining   INTEGER NOT NULL,
  note        TEXT,
  expires_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT credit_grants_pocket_known CHECK (pocket IN ('plan','topup')),
  CONSTRAINT credit_grants_source_known CHECK (source IN
    ('starter','bonus','purchase','plan','admin')),
  CONSTRAINT credit_grants_amount_positive CHECK (amount > 0),
  CONSTRAINT credit_grants_remaining_range CHECK (remaining >= 0 AND remaining <= amount),
  CONSTRAINT credit_grants_source_ref_once UNIQUE (owner_id, source_ref)
);
CREATE INDEX IF NOT EXISTS credit_grants_owner_spendable_idx
  ON credit_grants (owner_id) WHERE remaining > 0;
CREATE TABLE IF NOT EXISTS credit_holds (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  action        TEXT NOT NULL,
  amount        INTEGER NOT NULL,
  allocations   JSONB NOT NULL DEFAULT '[]'::jsonb,
  status        TEXT NOT NULL,
  subject_kind  TEXT NOT NULL,
  subject_id    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at    TIMESTAMPTZ,
  CONSTRAINT credit_holds_status_known CHECK (status IN ('held','captured','released')),
  CONSTRAINT credit_holds_amount_positive CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS credit_holds_open_idx
  ON credit_holds (subject_kind, created_at) WHERE status = 'held';
CREATE INDEX IF NOT EXISTS credit_holds_owner_idx ON credit_holds (owner_id, created_at);
CREATE TABLE IF NOT EXISTS credit_ledger (
  id          BIGSERIAL PRIMARY KEY,
  owner_id    TEXT NOT NULL,
  entry       TEXT NOT NULL,
  delta       INTEGER NOT NULL,
  grant_id    TEXT,
  hold_id     TEXT,
  action      TEXT,
  note        TEXT,
  actor       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT credit_ledger_entry_known CHECK (entry IN
    ('grant','hold','capture','release','adjust'))
);
CREATE INDEX IF NOT EXISTS credit_ledger_owner_idx ON credit_ledger (owner_id, id DESC);
CREATE TABLE IF NOT EXISTS credit_prices (
  action      TEXT PRIMARY KEY,
  credits     INTEGER NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT,
  CONSTRAINT credit_prices_credits_range CHECK (credits >= 0 AND credits <= 100000)
);
CREATE TABLE IF NOT EXISTS credit_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT
);
CREATE TABLE IF NOT EXISTS credit_codes (
  code        TEXT PRIMARY KEY,
  credits     INTEGER NOT NULL,
  valid_days  INTEGER,
  expires_at  TIMESTAMPTZ,
  max_uses    INTEGER,
  uses        INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT true,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  TEXT,
  CONSTRAINT credit_codes_credits_positive CHECK (credits > 0 AND credits <= 100000),
  CONSTRAINT credit_codes_valid_days_positive CHECK (valid_days IS NULL OR valid_days > 0),
  CONSTRAINT credit_codes_max_uses_positive CHECK (max_uses IS NULL OR max_uses > 0)
);
CREATE TABLE IF NOT EXISTS credit_code_redemptions (
  code         TEXT NOT NULL,
  owner_id     TEXT NOT NULL,
  grant_id     TEXT NOT NULL,
  redeemed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (code, owner_id)
);
`,
    },
    {
      version: 2,
      name: 'account-details',
      up: `
ALTER TABLE credit_accounts ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE credit_accounts ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE credit_accounts ADD COLUMN IF NOT EXISTS level TEXT;
ALTER TABLE credit_accounts ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS credit_accounts_email_idx ON credit_accounts (lower(email));
`,
    },
  ],
};

/** Create the tables, or bring them up to date. Safe on every start. */
export async function ensureCreditSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, CREDIT_MIGRATIONS);
}
