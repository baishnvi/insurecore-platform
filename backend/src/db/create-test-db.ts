import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../observability/logger.js';

/**
 * Creates the isolated test database if it does not exist. Safe to re-run.
 * Uses TEST_DATABASE_URL; never touches the development database.
 */
async function main(): Promise<void> {
  const testUrl = new URL(
    env.TEST_DATABASE_URL ??
      'postgresql://insurecore:insurecore_local_only@localhost:5432/insurecore_test',
  );
  const databaseName = testUrl.pathname.replace(/^\//, '');
  if (!/^[a-z0-9_]+$/i.test(databaseName)) {
    throw new Error('Test database name must be alphanumeric/underscore');
  }

  testUrl.pathname = '/postgres';
  const client = new pg.Client({ connectionString: testUrl.toString() });
  await client.connect();
  try {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      databaseName,
    ]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE "${databaseName}"`);
      logger.info({ databaseName }, 'test database created');
    } else {
      logger.info({ databaseName }, 'test database already exists');
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  logger.error({ err }, 'test database setup failed');
  process.exitCode = 1;
});
