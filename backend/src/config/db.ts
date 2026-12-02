import pg from 'pg';
import type { Pool as PgPool, PoolClient as PgPoolClient, PoolConfig } from 'pg';
import { databaseUrl } from './env.ts';

export type DbPool = PgPool;
export type DbClient = PgPool | PgPoolClient;

function isLocalDatabaseUrl(connectionString: string): boolean {
  if (!connectionString) {
    return true;
  }
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1'
    );
  } catch {
    return false;
  }
}

function createPoolConfig(connectionString: string): PoolConfig {
  const useSsl = !isLocalDatabaseUrl(connectionString);
  return {
    connectionString: connectionString || undefined,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  };
}

export const pool: PgPool = new pg.Pool(createPoolConfig(databaseUrl));

export async function inTransaction<T>(
  work: (client: PgPoolClient) => Promise<T>,
  db: DbClient = pool,
): Promise<T> {
  if ('release' in db) return work(db);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function inReadSnapshot<T>(read: (db: DbClient) => Promise<T>, db: DbClient = pool) {
  if ('release' in db) return read(db);
  return inTransaction(async tx => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return read(tx);
  }, db);
}

export function requireDatabaseUrl(): string {
  if (!databaseUrl) {
    throw new Error('Configure CLIENT_ADMIN_DATABASE_URL (TEST_DATABASE_URL for tests)');
  }
  return databaseUrl;
}
