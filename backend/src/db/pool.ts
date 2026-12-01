import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../observability/logger.js';

const { Pool, types } = pg;

// Numeric stays a string so money never passes through binary floating point.
types.setTypeParser(1700, (value: string) => value);
// DATE stays YYYY-MM-DD instead of being shifted by the server timezone.
types.setTypeParser(1082, (value: string) => value);

let pool: pg.Pool | null = null;
let poolClosed = false;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.DATABASE_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: env.SERVICE_NAME,
    });
    pool.on('error', (err) => logger.error({ err }, 'idle postgres client error'));
    poolClosed = false;
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (!pool || poolClosed) return;
  poolClosed = true;
  await pool.end();
  pool = null;
}

export type Queryable = pg.Pool | pg.PoolClient;

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
  db: Queryable = getPool(),
): Promise<pg.QueryResult<T>> {
  return db.query<T>(text, params);
}

export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
  options: { isolation?: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE' } = {},
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    if (options.isolation) {
      await client.query(`SET TRANSACTION ISOLATION LEVEL ${options.isolation}`);
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      logger.error({ err: rollbackError }, 'rollback failed');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function pingDatabase(): Promise<{ status: 'ok' | 'fail'; detail?: string }> {
  try {
    const started = Date.now();
    await getPool().query('SELECT 1');
    return { status: 'ok', detail: `roundtrip ${Date.now() - started}ms` };
  } catch {
    return { status: 'fail', detail: 'database connection failed' };
  }
}

export { Pool };
export type { PoolClient } from 'pg';
