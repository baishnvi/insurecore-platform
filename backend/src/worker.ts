import { Worker } from 'bullmq';
import { evaluateCompleteness } from './domain/claims.js';
import { getPool, closePool } from './db/pool.js';
import { logger } from './observability/logger.js';
import { redisConnection } from './integrations/queue.js';
import type { PoolClient } from 'pg';

const connection = redisConnection();

async function markJob(
  client: PoolClient,
  queue: string,
  jobId: string,
  status: string,
  error?: string,
): Promise<void> {
  await client.query(
    `UPDATE jobs SET status = $3, last_error = $4, updated_at = now(),
            attempts = attempts + 1,
            completed_at = CASE WHEN $3 IN ('completed','failed') THEN now() ELSE completed_at END
      WHERE queue = $1 AND job_id = $2`,
    [queue, jobId, status, error ?? null],
  );
}

async function scanDocument(documentId: string): Promise<{ clean: boolean; reason?: string }> {
  const result = await getPool().query<{ storage_key: string; scan_status: string }>(
    'SELECT storage_key, scan_status FROM documents WHERE id = $1',
    [documentId],
  );
  const document = result.rows[0];
  if (!document) return { clean: false, reason: 'document missing' };
  if (document.scan_status !== 'pending') {
    return { clean: document.scan_status === 'clean' };
  }
  const { createStorage } = await import('./integrations/storage.js');
  const storage = createStorage();
  try {
    const data = await storage.get(document.storage_key);
    // Sandbox malware heuristic: the EICAR test signature and explicit
    // executable magic numbers are rejected. Production would call a scanner.
    const text = data.toString('latin1');
    const infected =
      text.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ||
      data.subarray(0, 2).toString('latin1') === 'MZ' ||
      data.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
    await getPool().query(
      `UPDATE documents SET scan_status = $2 WHERE id = $1 AND scan_status = 'pending'`,
      [documentId, infected ? 'infected' : 'clean'],
    );
    return { clean: !infected, reason: infected ? 'malware signature detected' : undefined };
  } catch {
    await getPool().query(
      `UPDATE documents SET scan_status = 'failed' WHERE id = $1 AND scan_status = 'pending'`,
      [documentId],
    );
    return { clean: false, reason: 'scan failed' };
  }
}

const worker = new Worker(
  'insurecore',
  async (job) => {
    const client = await getPool().connect();
    try {
      await markJob(client, job.name, String(job.id), 'processing');
      if (job.name === 'document.scan') {
        const documentId = String((job.data as { documentId?: string }).documentId ?? '');
        const claimId = String((job.data as { claimId?: string }).claimId ?? '');
        if (!documentId) throw new Error('documentId missing from job payload');
        const scan = await scanDocument(documentId);
        if (claimId) {
          await client.query('BEGIN');
          await evaluateCompleteness(client, claimId, 'system');
          await client.query('COMMIT');
        }
        await markJob(client, job.name, String(job.id), 'completed');
        return { documentId, clean: scan.clean, reason: scan.reason };
      }
      if (job.name === 'notification.send') {
        logger.info({ template: (job.data as { template?: string }).template }, 'notification dispatched');
        await markJob(client, job.name, String(job.id), 'completed');
        return { delivered: true };
      }
      await markJob(client, job.name, String(job.id), 'completed');
      return { ignored: true };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      await markJob(
        client,
        job.name,
        String(job.id),
        'failed',
        err instanceof Error ? err.message.slice(0, 300) : 'job failed',
      );
      throw err;
    } finally {
      client.release();
    }
  },
  { connection, concurrency: 4 },
);

worker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, queue: job?.name, err: err.message }, 'background job failed');
});

logger.info('worker started');

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'worker shutting down');
  await worker.close();
  await connection.quit();
  await closePool();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
