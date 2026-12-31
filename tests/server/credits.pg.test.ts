/**
 * Studyzi credits on PostgreSQL: the starter gift, holds (which credits they
 * take, refusing without enough, two at once), settling them (by hand and from
 * how a classroom run or a video ended), bonus codes, and what the admin page
 * does (codes, finding students, adding and removing credits), and buying
 * credits (products, payments confirmed once, plans and their renewal).
 */
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ensureCreditSchema } from '@/lib/persistence/credits';
import {
  adjustCreditsIn,
  createCode,
  listCodes,
  readStudent,
  recordAccountDetails,
  searchStudents,
  setCodeActive,
} from '@/lib/server/credits/admin';
import {
  grantCreditsIn,
  holdCreditsIn,
  openAccountIn,
  readBalance,
  readHistory,
  redeemCodeIn,
  setPrice,
  settleHoldIn,
  topupExpiry,
  type CreditSettings,
} from '@/lib/server/credits/ledger';
import { checkNewPageIn, holdNewStageIn } from '@/lib/server/credits/agent-stage';
import {
  MAX_RECENT_PAYMENTS,
  PAYMENT_GIVE_UP_MS,
  applyPaymentStatusIn,
  createPaymentIn,
  expireStalePayments,
  findPaymentByProviderRef,
  listPayments,
  listPaymentsToCheck,
  listProducts,
  markPaymentStarted,
  readPayment,
  readPlanStatus,
  saveProduct,
} from '@/lib/server/credits/payments';
import { settleOpenHolds } from '@/lib/server/credits/settle';
import type { CreditDatabase } from '@/lib/server/credits/store';

const contractUrl = process.env.PG_CONTRACT_URL;
const TEST_SCHEMA = 'studyzi_credits_test';
const OWNER = 'supabase:11111111-1111-4111-8111-111111111111';
const OTHER = 'supabase:22222222-2222-4222-8222-222222222222';
const SETTINGS: CreditSettings = {
  starterCredits: 15,
  topupValidDays: 365,
  maxPagesPerClassroom: 0,
};

describe.skipIf(!contractUrl)('Studyzi credits on PostgreSQL', () => {
  let admin: Pool;
  let pool: Pool;
  let db: CreditDatabase;

  beforeAll(async () => {
    admin = new Pool({ connectionString: contractUrl });
    await admin.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    await admin.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
    pool = new Pool({
      connectionString: contractUrl,
      options: `-c search_path=${TEST_SCHEMA}`,
      max: 6,
    });
    await ensureCreditSchema(pool);
    // A stand-in for the run table the reconciler reads.
    await pool.query(
      `CREATE TABLE generation_runs (id TEXT PRIMARY KEY, state TEXT NOT NULL,
         scenes_completed INTEGER NOT NULL DEFAULT 0)`,
    );
    // Stand-ins for the document store's classroom and page tables.
    await pool.query(
      `CREATE TABLE document_stages (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT 'Untitled')`,
    );
    await pool.query(
      `CREATE TABLE document_scenes (stage_id TEXT NOT NULL REFERENCES document_stages(id)
         ON DELETE CASCADE, id TEXT NOT NULL, PRIMARY KEY (stage_id, id))`,
    );
    // Deleting a course retires it here and keeps its rows.
    await pool.query(
      `CREATE TABLE stage_meta (stage_id TEXT PRIMARY KEY REFERENCES document_stages(id)
         ON DELETE CASCADE, deleted_at TIMESTAMPTZ)`,
    );
    db = {
      pool,
      async transaction(body) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await body(client);
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
    };
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE credit_accounts, credit_grants, credit_holds, credit_ledger, credit_prices,
                credit_settings, credit_codes, credit_code_redemptions, generation_runs,
                stage_meta, document_scenes, document_stages, credit_products, credit_payments`,
    );
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    await admin?.end();
  });

  const grant = (
    ownerId: string,
    amount: number,
    options: { pocket?: 'plan' | 'topup'; ref?: string; days?: number } = {},
  ) =>
    db.transaction((tx) =>
      grantCreditsIn(tx, {
        ownerId,
        pocket: options.pocket ?? 'topup',
        source: options.pocket === 'plan' ? 'plan' : 'admin',
        sourceRef: options.ref ?? `test:${Math.random()}`,
        amount,
        expiresAt: options.days === undefined ? null : topupExpiry(options.days),
        actor: 'test',
      }),
    );

  const hold = (
    ownerId: string,
    id: string,
    action: 'classroom' | 'visualise-video' = 'classroom',
  ) =>
    db.transaction((tx) =>
      holdCreditsIn(tx, {
        holdId: id,
        ownerId,
        action,
        subjectKind: action === 'classroom' ? 'generation-run' : 'visualise-video',
        subjectId: id.replace(/^[a-z-]+:/, ''),
      }),
    );

  it('grants the starter credits once, when the account is first opened', async () => {
    expect(await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS))).toBe(true);
    expect(await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS))).toBe(false);
    expect((await readBalance(pool, OWNER)).total).toBe(15);
    const history = await readHistory(pool, OWNER);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ entry: 'grant', delta: 15, source: 'starter' });
  });

  it('grants nothing when the starter amount is 0, and never later', async () => {
    await db.transaction((tx) => openAccountIn(tx, OWNER, { ...SETTINGS, starterCredits: 0 }));
    await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS));
    expect((await readBalance(pool, OWNER)).total).toBe(0);
  });

  it('never grants the same source reference twice', async () => {
    expect(await grant(OWNER, 10, { ref: 'pesepay:abc' })).not.toBeNull();
    expect(await grant(OWNER, 10, { ref: 'pesepay:abc' })).toBeNull();
    expect((await readBalance(pool, OWNER)).total).toBe(10);
  });

  it('holds nothing for a free action', async () => {
    await grant(OWNER, 5);
    expect(await hold(OWNER, 'run:free')).toEqual({ ok: true, holdId: null, amount: 0 });
    expect((await readBalance(pool, OWNER)).total).toBe(5);
  });

  it('refuses without enough credits and changes nothing', async () => {
    await setPrice(pool, 'classroom', 10, 'admin');
    await grant(OWNER, 4);
    expect(await hold(OWNER, 'run:r1')).toEqual({ ok: false, needed: 10, balance: 4 });
    expect((await readBalance(pool, OWNER)).total).toBe(4);
    const holds = await pool.query('SELECT 1 FROM credit_holds');
    expect(holds.rows).toHaveLength(0);
  });

  it('takes plan credits first, then the soonest to expire, and a refund puts them back', async () => {
    await setPrice(pool, 'classroom', 10, 'admin');
    const late = await grant(OWNER, 6, { days: 300 });
    const soon = await grant(OWNER, 3, { days: 10 });
    const plan = await grant(OWNER, 4, { pocket: 'plan', days: 30 });
    const held = await hold(OWNER, 'run:r1');
    expect(held).toEqual({ ok: true, holdId: 'run:r1', amount: 10 });

    const remaining = async () =>
      Object.fromEntries(
        (
          await pool.query<{ id: string; remaining: number }>(
            'SELECT id, remaining FROM credit_grants',
          )
        ).rows.map((row) => [row.id, row.remaining]),
      );
    expect(await remaining()).toEqual({ [plan!]: 0, [soon!]: 0, [late!]: 3 });
    expect(await readBalance(pool, OWNER)).toMatchObject({ total: 3, held: 10 });

    expect(await db.transaction((tx) => settleHoldIn(tx, 'run:r1', 'released'))).toBe(true);
    expect(await remaining()).toEqual({ [plan!]: 4, [soon!]: 3, [late!]: 6 });
    expect(await readBalance(pool, OWNER)).toMatchObject({ total: 13, held: 0 });
    // Settling again changes nothing.
    expect(await db.transaction((tx) => settleHoldIn(tx, 'run:r1', 'captured'))).toBe(false);
    expect((await readBalance(pool, OWNER)).total).toBe(13);
  });

  it('a captured hold stays spent, and the history shows the use', async () => {
    await setPrice(pool, 'classroom', 5, 'admin');
    await grant(OWNER, 5);
    await hold(OWNER, 'run:r1');
    await db.transaction((tx) => settleHoldIn(tx, 'run:r1', 'captured'));
    expect(await readBalance(pool, OWNER)).toMatchObject({ total: 0, held: 0 });
    const history = await readHistory(pool, OWNER);
    expect(history.map((item) => [item.entry, item.delta])).toEqual([
      ['hold', -5],
      ['grant', 5],
    ]);
  });

  it('holding the same id again answers the first hold and charges once', async () => {
    await setPrice(pool, 'classroom', 5, 'admin');
    await grant(OWNER, 20);
    await hold(OWNER, 'run:r1');
    expect(await hold(OWNER, 'run:r1')).toEqual({ ok: true, holdId: 'run:r1', amount: 5 });
    expect((await readBalance(pool, OWNER)).total).toBe(15);
  });

  it('two starts at once cannot spend the same credits', async () => {
    await setPrice(pool, 'classroom', 10, 'admin');
    await grant(OWNER, 15);
    const results = await Promise.all([hold(OWNER, 'run:a'), hold(OWNER, 'run:b')]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect((await readBalance(pool, OWNER)).total).toBe(5);
  });

  it("one owner's credits are never spent for another", async () => {
    await setPrice(pool, 'classroom', 10, 'admin');
    await grant(OTHER, 50);
    expect(await hold(OWNER, 'run:r1')).toEqual({ ok: false, needed: 10, balance: 0 });
    expect((await readBalance(pool, OTHER)).total).toBe(50);
  });

  it('expired credits are not spendable', async () => {
    await setPrice(pool, 'classroom', 5, 'admin');
    const id = await grant(OWNER, 10, { days: 30 });
    await pool.query(
      `UPDATE credit_grants SET expires_at = now() - interval '1 day' WHERE id = $1`,
      [id],
    );
    expect((await readBalance(pool, OWNER)).total).toBe(0);
    expect(await hold(OWNER, 'run:r1')).toEqual({ ok: false, needed: 5, balance: 0 });
  });

  it('settles classroom holds from how the run ended', async () => {
    await setPrice(pool, 'classroom', 5, 'admin');
    await grant(OWNER, 100);
    for (const id of ['done', 'gave-up', 'partial', 'paused', 'running'])
      await hold(OWNER, `run:${id}`);
    await pool.query(
      `INSERT INTO generation_runs (id, state, scenes_completed) VALUES
         ('done', 'completed', 8), ('gave-up', 'ended', 0), ('partial', 'ended', 3),
         ('paused', 'paused', 2), ('running', 'generating', 1)`,
    );
    expect(await settleOpenHolds(db)).toBe(3);
    const statuses = Object.fromEntries(
      (
        await pool.query<{ id: string; status: string }>('SELECT id, status FROM credit_holds')
      ).rows.map((row) => [row.id, row.status]),
    );
    expect(statuses).toEqual({
      'run:done': 'captured',
      'run:gave-up': 'released',
      'run:partial': 'captured',
      'run:paused': 'held',
      'run:running': 'held',
    });
    // 5 holds of 5, one refunded.
    expect(await readBalance(pool, OWNER)).toMatchObject({ total: 80, held: 10 });
    // Only the one run when asked about it.
    await pool.query(
      `UPDATE generation_runs SET state = 'ended', scenes_completed = 0 WHERE id = 'paused'`,
    );
    await pool.query(`UPDATE generation_runs SET state = 'completed' WHERE id = 'running'`);
    expect(await settleOpenHolds(db, { runId: 'paused' })).toBe(1);
    expect((await readBalance(pool, OWNER)).held).toBe(5);
  });

  it('refunds a video hold whose job is gone, and leaves a recent one', async () => {
    await setPrice(pool, 'visualise-video', 4, 'admin');
    await grant(OWNER, 20);
    await hold(OWNER, 'visualise-video:old', 'visualise-video');
    await hold(OWNER, 'visualise-video:new', 'visualise-video');
    await pool.query(
      `UPDATE credit_holds SET created_at = now() - interval '2 hours' WHERE id = 'visualise-video:old'`,
    );
    expect(await settleOpenHolds(db, { ownerId: OWNER })).toBe(1);
    expect(await readBalance(pool, OWNER)).toMatchObject({ total: 16, held: 4 });
  });

  describe('bonus codes', () => {
    const redeem = (ownerId: string, code: string) =>
      db.transaction((tx) => redeemCodeIn(tx, ownerId, code, SETTINGS));

    beforeEach(async () => {
      await pool.query(
        `INSERT INTO credit_codes (code, credits, max_uses, expires_at, active) VALUES
           ('STUDYZI-JOIN', 10, NULL, NULL, true),
           ('ONE-ONLY', 5, 1, NULL, true),
           ('OLD', 5, NULL, now() - interval '1 day', true),
           ('OFF', 5, NULL, NULL, false)`,
      );
    });

    it('adds the credits once per student, whatever the case and spaces', async () => {
      expect(await redeem(OWNER, '  studyzi-join ')).toMatchObject({ ok: true, credits: 10 });
      expect(await redeem(OWNER, 'STUDYZI-JOIN')).toEqual({
        ok: false,
        reason: 'already-redeemed',
      });
      expect(await redeem(OTHER, 'STUDYZI-JOIN')).toMatchObject({ ok: true, credits: 10 });
      expect((await readBalance(pool, OWNER)).total).toBe(10);
      const history = await readHistory(pool, OWNER);
      expect(history[0]).toMatchObject({ source: 'bonus', code: 'STUDYZI-JOIN', delta: 10 });
    });

    it('refuses unknown, switched-off, expired and used-up codes', async () => {
      expect(await redeem(OWNER, 'NOPE-123')).toEqual({ ok: false, reason: 'unknown' });
      expect(await redeem(OWNER, 'OFF')).toEqual({ ok: false, reason: 'unknown' });
      expect(await redeem(OWNER, 'OLD')).toEqual({ ok: false, reason: 'expired' });
      expect(await redeem(OWNER, '!!')).toEqual({ ok: false, reason: 'unknown' });
      expect(await redeem(OWNER, 'ONE-ONLY')).toMatchObject({ ok: true });
      expect(await redeem(OTHER, 'ONE-ONLY')).toEqual({ ok: false, reason: 'used-up' });
      expect((await readBalance(pool, OTHER)).total).toBe(0);
    });
  });

  describe('admin', () => {
    const adjust = (ownerId: string, amount: number, reason = 'Test') =>
      db.transaction((tx) =>
        adjustCreditsIn(tx, { ownerId, amount, reason, actor: 'admin' }, SETTINGS),
      );

    it('creates a code once, normalized, with its limits, and switches it off and on', async () => {
      expect(
        await createCode(pool, { code: ' whatsapp-dec ', credits: 20, maxUses: 100 }, 'admin'),
      ).toEqual({ ok: true, code: 'WHATSAPP-DEC' });
      expect(await createCode(pool, { code: 'WHATSAPP-DEC', credits: 5 }, 'admin')).toEqual({
        ok: false,
        reason: 'exists',
      });
      expect(await createCode(pool, { code: 'x', credits: 5 }, 'admin')).toEqual({
        ok: false,
        reason: 'invalid-code',
      });
      expect(await createCode(pool, { code: 'FREE', credits: 0 }, 'admin')).toEqual({
        ok: false,
        reason: 'invalid-credits',
      });
      expect(await createCode(pool, { code: 'FREE', credits: 5, maxUses: 0 }, 'admin')).toEqual({
        ok: false,
        reason: 'invalid-limits',
      });

      const [code] = await listCodes(pool);
      expect(code).toMatchObject({
        code: 'WHATSAPP-DEC',
        credits: 20,
        maxUses: 100,
        uses: 0,
        active: true,
      });

      await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS));
      expect(await setCodeActive(pool, 'whatsapp-dec', false)).toBe(true);
      expect(
        await db.transaction((tx) => redeemCodeIn(tx, OWNER, 'WHATSAPP-DEC', SETTINGS)),
      ).toMatchObject({
        ok: false,
        reason: 'unknown',
      });
      await setCodeActive(pool, 'WHATSAPP-DEC', true);
      expect(
        await db.transaction((tx) => redeemCodeIn(tx, OWNER, 'WHATSAPP-DEC', SETTINGS)),
      ).toMatchObject({
        ok: true,
        credits: 20,
      });
      expect((await listCodes(pool))[0].uses).toBe(1);
      expect(await setCodeActive(pool, 'NO-SUCH', false)).toBe(false);
    });

    it('finds students by any part of their email or name, any case', async () => {
      await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS));
      await db.transaction((tx) => openAccountIn(tx, OTHER, { ...SETTINGS, starterCredits: 0 }));
      await recordAccountDetails(pool, OWNER, {
        email: 'Tendai.Moyo@example.com',
        name: 'Tendai Moyo',
        level: 'A Level',
      });
      await recordAccountDetails(pool, OTHER, {
        email: 'rufaro@example.com',
        name: null,
        level: null,
      });

      expect((await searchStudents(pool, 'tendai')).map((s) => s.ownerId)).toEqual([OWNER]);
      expect((await searchStudents(pool, 'MOYO@EX')).map((s) => s.ownerId)).toEqual([OWNER]);
      expect((await searchStudents(pool, 'example.com')).length).toBe(2);
      // LIKE wildcards in the query are matched literally.
      expect(await searchStudents(pool, '%')).toEqual([]);
      expect((await searchStudents(pool, '')).length).toBe(2);

      const student = await readStudent(pool, OWNER);
      expect(student).toMatchObject({
        email: 'Tendai.Moyo@example.com',
        level: 'A Level',
        balance: 15,
      });
      // A later sign-in without a name keeps the one on record.
      await recordAccountDetails(pool, OWNER, {
        email: 'tendai@example.com',
        name: null,
        level: null,
      });
      expect(await readStudent(pool, OWNER)).toMatchObject({
        email: 'tendai@example.com',
        name: 'Tendai Moyo',
      });
      expect(await readStudent(pool, 'supabase:nobody')).toBeNull();
    });

    it('adds and removes credits with a reason the student sees', async () => {
      await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS));
      expect(await adjust(OWNER, 10, 'EcoCash ref 123')).toEqual({ ok: true, balance: 25 });
      expect(await adjust(OWNER, -20, 'Duplicate payment')).toEqual({ ok: true, balance: 5 });
      expect(await adjust(OWNER, -6)).toEqual({ ok: false, reason: 'not-enough', balance: 5 });
      expect(await adjust(OWNER, 0)).toEqual({ ok: false, reason: 'invalid-amount' });
      expect(await adjust(OWNER, 5, '  ')).toEqual({ ok: false, reason: 'no-reason' });
      expect(await adjust('supabase:nobody', 5)).toEqual({ ok: false, reason: 'unknown-student' });

      const history = await readHistory(pool, OWNER, 10);
      expect(history.slice(0, 2).map((item) => [item.delta, item.note])).toEqual([
        [-20, 'Duplicate payment'],
        [10, 'EcoCash ref 123'],
      ]);
      // Removing never leaves a grant below zero.
      const { rows } = await pool.query(
        'SELECT min(remaining) AS low FROM credit_grants WHERE owner_id = $1',
        [OWNER],
      );
      expect(Number(rows[0].low)).toBeGreaterThanOrEqual(0);
    });
  });

  describe('classrooms the chat assistant builds', () => {
    const STAGE = 'stage-abc';
    const holdStage = (ownerId: string, stageId = STAGE) =>
      db.transaction((tx) => holdNewStageIn(tx, ownerId, stageId));
    const checkPage = (pages: number, newPage = true, settings = SETTINGS, stageId = STAGE) =>
      db.transaction((tx) => checkNewPageIn(tx, OWNER, stageId, { pages, newPage }, settings));
    const age = (minutes: number) =>
      pool.query(`UPDATE credit_holds SET created_at = now() - make_interval(mins => $1)`, [
        minutes,
      ]);
    const status = async (holdId: string) =>
      (await pool.query('SELECT status FROM credit_holds WHERE id = $1', [holdId])).rows[0]
        ?.status as string | undefined;

    beforeEach(async () => {
      await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS));
      await setPrice(pool, 'classroom', 10, 'test');
    });

    it('holds the classroom price once per classroom, and refuses without enough', async () => {
      expect(await holdStage(OWNER)).toMatchObject({ ok: true, holdId: `stage:${STAGE}` });
      expect(await holdStage(OWNER)).toMatchObject({ ok: true });
      expect((await readBalance(pool, OWNER)).total).toBe(5);
      expect(await holdStage(OWNER, 'stage-two')).toEqual({
        ok: false,
        reason: 'no-credits',
        needed: 10,
        balance: 5,
      });
    });

    it('shows the classroom in the history, pending until it is charged', async () => {
      await holdStage(OWNER);
      await pool.query(`INSERT INTO document_stages (id, name) VALUES ($1, 'Solar System')`, [
        STAGE,
      ]);
      const [use] = await readHistory(pool, OWNER, 1);
      expect(use).toMatchObject({ entry: 'hold', pending: true, subject: 'Solar System' });
      await pool.query(`INSERT INTO document_scenes (stage_id, id) VALUES ($1, 'p1')`, [STAGE]);
      await settleOpenHolds(db);
      expect((await readHistory(pool, OWNER, 1))[0]).toMatchObject({
        pending: false,
        subject: 'Solar System',
      });
    });

    it('charges once the classroom has a page', async () => {
      await holdStage(OWNER);
      await pool.query(`INSERT INTO document_stages (id) VALUES ($1)`, [STAGE]);
      await settleOpenHolds(db);
      expect(await status(`stage:${STAGE}`)).toBe('held');
      await pool.query(`INSERT INTO document_scenes (stage_id, id) VALUES ($1, 'p1')`, [STAGE]);
      await settleOpenHolds(db);
      expect(await status(`stage:${STAGE}`)).toBe('captured');
      expect((await readBalance(pool, OWNER)).total).toBe(5);
    });

    it('refunds an empty classroom after a while, and a missing or deleted one sooner', async () => {
      await grant(OWNER, 30);
      await holdStage(OWNER);
      await holdStage(OWNER, 'stage-gone');
      await holdStage(OWNER, 'stage-deleted');
      await pool.query(`INSERT INTO document_stages (id) VALUES ($1), ('stage-deleted')`, [STAGE]);
      await pool.query(
        `INSERT INTO stage_meta (stage_id, deleted_at) VALUES ($1, NULL), ('stage-deleted', now())`,
        [STAGE],
      );
      await age(10);
      await settleOpenHolds(db);
      expect(await status(`stage:${STAGE}`)).toBe('held');
      expect(await status('stage:stage-gone')).toBe('released');
      expect(await status('stage:stage-deleted')).toBe('released');
      await age(31);
      await settleOpenHolds(db);
      expect(await status(`stage:${STAGE}`)).toBe('released');
      expect((await readBalance(pool, OWNER)).total).toBe(45);
    });

    it("charges a refunded classroom's first page again, and nothing else", async () => {
      // A classroom never held here (older, or made by a generation run) is not charged.
      expect(await checkPage(0)).toEqual({ ok: true });
      await holdStage(OWNER);
      // Held: its pages are already paid for.
      expect(await checkPage(0)).toEqual({ ok: true });
      await db.transaction((tx) => settleHoldIn(tx, `stage:${STAGE}`, 'released'));
      expect(await checkPage(0)).toEqual({ ok: true });
      expect(await status(`stage:${STAGE}:2`)).toBe('held');
      expect((await readBalance(pool, OWNER)).total).toBe(5);
      // Replacing a page, or a classroom that already has pages, takes nothing more.
      expect(await checkPage(0, false)).toEqual({ ok: true });
      expect(await checkPage(3)).toEqual({ ok: true });
      expect((await readBalance(pool, OWNER)).total).toBe(5);
    });

    it('keeps to the page limit for new pages only', async () => {
      const limited = { ...SETTINGS, maxPagesPerClassroom: 3 };
      expect(await checkPage(2, true, limited)).toEqual({ ok: true });
      expect(await checkPage(3, true, limited)).toEqual({
        ok: false,
        reason: 'page-limit',
        limit: 3,
        classroomPrice: 10,
      });
      expect(await checkPage(3, false, limited)).toEqual({ ok: true });
    });
  });

  describe('buying credits', () => {
    const DAY = 24 * 60 * 60 * 1000;

    const product = async (kind: 'plan' | 'pack', credits = 100, priceCents = 499) => {
      const saved = await saveProduct(
        pool,
        null,
        { kind, name: kind === 'plan' ? 'Student' : 'Extra 50', credits, priceCents },
        'admin',
      );
      if (!saved.ok) throw new Error(saved.reason);
      return saved.product;
    };

    const checkout = async (productId: string, now = new Date(), ownerId = OWNER) => {
      const created = await db.transaction((tx) =>
        createPaymentIn(tx, ownerId, productId, 'pesepay', now),
      );
      if (created.ok) {
        await markPaymentStarted(pool, created.payment.id, {
          providerRef: `PSP-${created.payment.id}`,
          redirectUrl: 'https://pay.pesepay.test/x',
          pollUrl: null,
        });
      }
      return created;
    };

    const confirm = (
      id: string,
      outcome: 'paid' | 'failed' | 'pending',
      amount: number | null = 4.99,
      now = new Date(),
    ) =>
      db.transaction((tx) =>
        applyPaymentStatusIn(
          tx,
          id,
          {
            outcome,
            providerStatus:
              outcome === 'paid' ? 'SUCCESS' : outcome === 'failed' ? 'FAILED' : 'PENDING',
            description: null,
            amount: amount === null ? null : { amount, currencyCode: 'USD' },
          },
          now,
        ),
      );

    it('checks what an admin enters for a product', async () => {
      expect(
        await saveProduct(pool, null, { kind: 'x', name: 'A', credits: 1, priceCents: 1 }, 'a'),
      ).toEqual({ ok: false, reason: 'invalid-kind' });
      expect(
        await saveProduct(pool, null, { kind: 'pack', name: ' ', credits: 1, priceCents: 1 }, 'a'),
      ).toEqual({ ok: false, reason: 'invalid-name' });
      expect(
        await saveProduct(pool, null, { kind: 'pack', name: 'A', credits: 0, priceCents: 1 }, 'a'),
      ).toEqual({ ok: false, reason: 'invalid-credits' });
      expect(
        await saveProduct(pool, null, { kind: 'pack', name: 'A', credits: 5, priceCents: 0 }, 'a'),
      ).toEqual({ ok: false, reason: 'invalid-price' });
      expect(
        await saveProduct(
          pool,
          null,
          { kind: 'plan', name: 'A', credits: 5, priceCents: 9, periodDays: 400 },
          'a',
        ),
      ).toEqual({ ok: false, reason: 'invalid-period' });
      const plan = await product('plan');
      expect(plan).toMatchObject({ kind: 'plan', periodDays: 30, currency: 'USD', active: true });
      const pack = await product('pack');
      expect(pack.periodDays).toBeNull();
      // A change keeps the kind, and switching off hides it from students.
      const changed = await saveProduct(
        pool,
        plan.id,
        { kind: 'pack', priceCents: 599, active: false },
        'a',
      );
      expect(changed).toMatchObject({
        ok: true,
        product: { kind: 'plan', priceCents: 599, active: false },
      });
      expect((await listProducts(pool, { activeOnly: true })).map((p) => p.id)).toEqual([pack.id]);
    });

    it('adds a paid pack once, however often it is confirmed', async () => {
      const pack = await product('pack', 50, 299);
      const created = await checkout(pack.id);
      if (!created.ok) throw new Error(created.reason);
      const id = created.payment.id;
      expect((await readPayment(pool, id))?.status).toBe('pending');
      expect((await confirm(id, 'paid', 2.99))?.changed).toBe(true);
      expect((await confirm(id, 'paid', 2.99))?.changed).toBe(false);
      const balance = await readBalance(pool, OWNER);
      expect(balance).toMatchObject({ total: 50, topup: 50, plan: 0 });
      expect(await readPayment(pool, id)).toMatchObject({
        status: 'paid',
        providerStatus: 'SUCCESS',
      });
      const [entry] = await readHistory(pool, OWNER, 1);
      expect(entry).toMatchObject({
        entry: 'grant',
        source: 'purchase',
        delta: 50,
        note: 'Extra 50',
      });
    });

    it('adds nothing for a failed payment, and a failed payment stays failed', async () => {
      const pack = await product('pack');
      const created = await checkout(pack.id);
      if (!created.ok) throw new Error(created.reason);
      await confirm(created.payment.id, 'failed');
      expect((await confirm(created.payment.id, 'paid'))?.changed).toBe(false);
      expect((await readBalance(pool, OWNER)).total).toBe(0);
      expect((await readPayment(pool, created.payment.id))?.status).toBe('failed');
    });

    it('adds nothing when less than the price, or another currency, was paid', async () => {
      const pack = await product('pack', 50, 499);
      const low = await checkout(pack.id);
      if (!low.ok) throw new Error(low.reason);
      await confirm(low.payment.id, 'paid', 0.5);
      expect(await readPayment(pool, low.payment.id)).toMatchObject({ status: 'failed' });
      expect((await readPayment(pool, low.payment.id))?.failure).toMatch(/does not match/);
      const unknown = await checkout(pack.id);
      if (!unknown.ok) throw new Error(unknown.reason);
      await confirm(unknown.payment.id, 'paid', null);
      expect((await readPayment(pool, unknown.payment.id))?.status).toBe('failed');
      expect((await readBalance(pool, OWNER)).total).toBe(0);
    });

    it('keeps checking a payment still in progress, less often each time', async () => {
      const pack = await product('pack');
      const created = await checkout(pack.id);
      if (!created.ok) throw new Error(created.reason);
      const now = new Date();
      expect((await listPaymentsToCheck(pool, now)).map((p) => p.id)).toEqual([created.payment.id]);
      await confirm(created.payment.id, 'pending', 4.99, now);
      expect(await readPayment(pool, created.payment.id)).toMatchObject({
        status: 'pending',
        checks: 1,
      });
      // Checked once: due again after two minutes, not before.
      expect(await listPaymentsToCheck(pool, new Date(now.getTime() + 60_000))).toEqual([]);
      expect(await listPaymentsToCheck(pool, new Date(now.getTime() + 121_000))).toHaveLength(1);
    });

    it('gives up on unfinished payments, but still honours a late confirmation', async () => {
      const pack = await product('pack', 50, 499);
      const created = await checkout(pack.id);
      if (!created.ok) throw new Error(created.reason);
      expect(
        await expireStalePayments(pool, new Date(Date.now() + PAYMENT_GIVE_UP_MS + 1000)),
      ).toBe(1);
      expect((await readPayment(pool, created.payment.id))?.status).toBe('expired');
      await confirm(created.payment.id, 'paid');
      expect((await readPayment(pool, created.payment.id))?.status).toBe('paid');
      expect((await readBalance(pool, OWNER)).total).toBe(50);
    });

    it('starts a plan, lets it be renewed only in its last days, and chains the periods', async () => {
      const plan = await product('plan', 100, 499);
      const start = new Date();
      const first = await checkout(plan.id, start);
      if (!first.ok) throw new Error(first.reason);
      await confirm(first.payment.id, 'paid', 4.99, start);
      const status = await readPlanStatus(pool, OWNER, start);
      expect(status.current).toMatchObject({
        name: 'Student',
        credits: 100,
        renewable: false,
        daysLeft: 30,
      });
      const endsAt = Date.parse(status.current!.endsAt);
      expect(endsAt - start.getTime()).toBe(30 * DAY);
      expect(await readBalance(pool, OWNER)).toMatchObject({ plan: 100, topup: 0 });

      // Too early to renew.
      expect(await checkout(plan.id, new Date(start.getTime() + 10 * DAY))).toEqual({
        ok: false,
        reason: 'plan-active',
      });
      // In the last week: the new period starts when this one ends.
      const late = new Date(endsAt - 3 * DAY);
      const renewal = await checkout(plan.id, late);
      if (!renewal.ok) throw new Error(renewal.reason);
      await confirm(renewal.payment.id, 'paid', 4.99, late);
      const renewed = await readPayment(pool, renewal.payment.id);
      expect(Date.parse(renewed!.periodStartsAt!)).toBe(endsAt);
      expect(Date.parse(renewed!.periodEndsAt!)).toBe(endsAt + 30 * DAY);
      expect((await readPlanStatus(pool, OWNER, late)).current?.renewable).toBe(false);
      // Once every period is over, the plan shows as ended.
      const after = await readPlanStatus(pool, OWNER, new Date(endsAt + 31 * DAY));
      expect(after).toMatchObject({ current: null, ended: { name: 'Student', recent: true } });
    });

    it('refuses a product no longer sold, and too many checkouts at once', async () => {
      const pack = await product('pack');
      await saveProduct(pool, pack.id, { active: false }, 'admin');
      expect(await checkout(pack.id)).toEqual({ ok: false, reason: 'unknown-product' });
      await saveProduct(pool, pack.id, { active: true }, 'admin');
      for (let i = 0; i < MAX_RECENT_PAYMENTS; i += 1) {
        expect((await checkout(pack.id)).ok).toBe(true);
      }
      expect(await checkout(pack.id)).toEqual({ ok: false, reason: 'too-many' });
      // Another student is not affected.
      expect((await checkout(pack.id, new Date(), OTHER)).ok).toBe(true);
    });

    it('lists payments for the student and for the admin, and finds one by Pesepay reference', async () => {
      const pack = await product('pack');
      const mine = await checkout(pack.id);
      const theirs = await checkout(pack.id, new Date(), OTHER);
      if (!mine.ok || !theirs.ok) throw new Error('checkout');
      expect((await listPayments(pool, OWNER)).map((p) => p.id)).toEqual([mine.payment.id]);
      expect(await listPayments(pool, null)).toHaveLength(2);
      // The admin's list names the student by email once their account has one.
      await db.transaction((tx) => openAccountIn(tx, OWNER, SETTINGS));
      await recordAccountDetails(pool, OWNER, {
        email: 'tendai@example.com',
        name: null,
        level: null,
      });
      expect((await listPayments(pool, null)).find((p) => p.ownerId === OWNER)?.ownerEmail).toBe(
        'tendai@example.com',
      );
      expect(await readPayment(pool, theirs.payment.id, OWNER)).toBeNull();
      expect((await findPaymentByProviderRef(pool, 'pesepay', `PSP-${mine.payment.id}`))?.id).toBe(
        mine.payment.id,
      );
    });
  });
});
