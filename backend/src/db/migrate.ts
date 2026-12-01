import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import { env } from '../config/env.js';
import { logger } from '../observability/logger.js';

const direction = (process.argv[2] === 'down' ? 'down' : 'up') as 'up' | 'down';
const migrationsDir = fileURLToPath(new URL('../../migrations', import.meta.url));
const databaseUrl =
  direction === 'up' && env.MIGRATION_DATABASE_URL ? env.MIGRATION_DATABASE_URL : env.DATABASE_URL;

async function main(): Promise<void> {
  logger.info({ direction, migrationsDir }, 'running database migrations');
  await runner({
    databaseUrl,
    dir: migrationsDir,
    direction,
    migrationsTable: 'pgmigrations',
    verbose: false,
    log: (message: string) => logger.info({ migration: message }, 'migration'),
  });
  logger.info({ direction }, 'database migrations complete');
}

main().catch((err) => {
  logger.error({ err }, 'database migration failed');
  process.exitCode = 1;
});
