/**
 * Where credits live: the application's PostgreSQL, through the persistence
 * provider's pool, with the credit tables provisioned on first use (the way
 * render jobs provision theirs, `lib/server/render-queue/store.ts`).
 */
import type { Queryable } from '@openmaic/storage/document/pg';
import type { ConnectableQueryable } from '@openmaic/storage/server/reference';

import { isSupabaseAuthEnabled } from '@/lib/auth/supabase-env';
import { ensureCreditSchema } from '@/lib/persistence/credits';
import { withSchemaBootstrapLock } from '@/lib/persistence/schema-bootstrap-lock';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

/**
 * Credits are charged only with student accounts on and `CREDITS_ENABLED=true`:
 * a balance belongs to an account, and a deployment turns charging on
 * deliberately. Off, every action is free and nothing here is touched.
 */
export function isCreditsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CREDITS_ENABLED?.trim().toLowerCase() === 'true' && isSupabaseAuthEnabled();
}

const SCHEMA_STATE_KEY = Symbol.for('studyzi.credits.schema');
const schemaState = globalThis as typeof globalThis & {
  [SCHEMA_STATE_KEY]?: { connectionString: string; ready: Promise<void> };
};

export interface CreditDatabase {
  /** A pooled connection, for reads. */
  readonly pool: Queryable;
  /** Run `body` in one transaction on one connection. */
  transaction<T>(body: (tx: Queryable) => Promise<T>): Promise<T>;
}

/** The credit tables' database, provisioned on first use. */
export async function creditDatabase(): Promise<CreditDatabase> {
  const connectionString = process.env.DATABASE_URL ?? '';
  const persistence = await getServerPersistenceProvider(connectionString);
  const pool = persistence.pool as unknown as ConnectableQueryable;
  const cached = schemaState[SCHEMA_STATE_KEY];
  if (!cached || cached.connectionString !== connectionString) {
    const ready = withSchemaBootstrapLock(pool, ensureCreditSchema);
    schemaState[SCHEMA_STATE_KEY] = { connectionString, ready };
    ready.catch(() => {
      if (schemaState[SCHEMA_STATE_KEY]?.ready === ready) delete schemaState[SCHEMA_STATE_KEY];
    });
  }
  await schemaState[SCHEMA_STATE_KEY]!.ready;
  return {
    pool,
    async transaction(body) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await body(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

/** Forget the provisioned schema (tests that drop it). */
export function resetCreditSchemaForTests(): void {
  delete schemaState[SCHEMA_STATE_KEY];
}
