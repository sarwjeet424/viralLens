import pg from 'pg';
import { env } from '../config/env.js';
import { SCHEMA_SQL } from './schemaSql.js';

const { Pool } = pg;

let poolInstance: pg.Pool | null = null;
let schemaReadyPromise: Promise<void> | null = null;

function isLocalDatabaseUrl(url: string): boolean {
  return (
    url.includes('localhost') ||
    url.includes('127.0.0.1') ||
    url.includes('::1')
  );
}

export function getPool(): pg.Pool {
  if (!env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is not configured. Provide your Supabase PostgreSQL connection string.'
    );
  }

  if (!poolInstance) {
    const useSsl = !isLocalDatabaseUrl(env.DATABASE_URL);
    poolInstance = new Pool({
      connectionString: env.DATABASE_URL,
      // Keep connection count low on Vercel Serverless to respect Supabase free-tier pool limits
      max: process.env.VERCEL ? 3 : 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    });
  }

  return poolInstance;
}

/**
 * Ensures database schema & pgvector extension exist once per process.
 * Safe and idempotent across cold starts on Vercel Serverless.
 */
export async function ensureSchema(): Promise<void> {
  if (!env.DATABASE_URL) return;
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const pool = getPool();
      await pool.query(SCHEMA_SQL);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
