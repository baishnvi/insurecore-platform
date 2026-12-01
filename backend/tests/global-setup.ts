import { spawnSync } from 'node:child_process';

/**
 * Prepares the isolated test database once per Vitest run:
 *   1. creates the database when missing (never touches development data);
 *   2. applies every migration.
 *
 * The individual test files reseed the deterministic demo dataset.
 */
export default function globalSetup(): void {
  const testUrl =
    process.env.TEST_DATABASE_URL ??
    'postgresql://insurecore:insurecore_local_only@localhost:5433/insurecore_test';
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

  const create = spawnSync(npx, ['tsx', 'src/db/create-test-db.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, TEST_DATABASE_URL: testUrl, NODE_ENV: 'test', LOG_LEVEL: 'silent' },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (create.status !== 0) {
    throw new Error('Failed to create the test database');
  }

  const migrate = spawnSync(npx, ['tsx', 'src/db/migrate.ts', 'up'], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: testUrl, NODE_ENV: 'test', LOG_LEVEL: 'silent' },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (migrate.status !== 0) {
    throw new Error('Failed to migrate the test database');
  }
}
