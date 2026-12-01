import { logger } from '../observability/logger.js';
import { seedCli } from './seed.js';

seedCli().catch((err) => {
  // The CLI must fail loudly without printing secrets.
  logger.error({ err: err instanceof Error ? err.message : 'unknown error' }, 'seed failed');
  process.exitCode = 1;
});
