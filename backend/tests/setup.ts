import { resolve } from 'node:path';
import { afterAll } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? 'silent';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://insurecore:insurecore_local_only@localhost:5433/insurecore_test';
process.env.QUEUE_ENABLED = 'false';
process.env.PAYMENT_PROVIDER = 'inprocess';
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_ROOT = resolve(process.cwd(), '../infra/test-storage');
process.env.CORS_ORIGIN = 'http://localhost:3000';
process.env.PRICING_SERVICE_URL = 'http://127.0.0.1:9';
process.env.AUTH_COOKIE_SECURE = 'false';

// Dynamic import so DATABASE_URL is applied before the env module is parsed.
const { closePool } = await import('../src/db/pool.js');

afterAll(async () => {
  await closePool();
});
