import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { logger } from '../observability/logger.js';

export interface QueueAdapter {
  enqueue(queue: string, jobId: string, payload: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}

class BullQueueAdapter implements QueueAdapter {
  private queue: Queue;
  private connection: Redis;

  constructor() {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue('insurecore', { connection: this.connection });
  }

  async enqueue(queue: string, jobId: string, payload: Record<string, unknown>): Promise<void> {
    await getPool().query(
      `INSERT INTO jobs (queue, job_id, payload)
       VALUES ($1,$2,$3)
       ON CONFLICT (queue, job_id) DO NOTHING`,
      [queue, jobId, JSON.stringify(payload)],
    );
    await this.queue.add(queue, payload, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
    await this.connection.quit();
  }
}

const noopAdapter: QueueAdapter = {
  async enqueue(queue, jobId, payload) {
    await getPool().query(
      `INSERT INTO jobs (queue, job_id, status, attempts, payload)
       VALUES ($1,$2,'completed',1,$3)
       ON CONFLICT (queue, job_id) DO NOTHING`,
      [queue, jobId, JSON.stringify(payload)],
    );
  },
  async close() {},
};

let adapter: QueueAdapter | null = null;

export function getQueue(): QueueAdapter {
  if (!adapter) {
    if (env.QUEUE_ENABLED) {
      adapter = new BullQueueAdapter();
    } else {
      logger.info('queue disabled; jobs recorded without background execution');
      adapter = noopAdapter;
    }
  }
  return adapter;
}

export function redisConnection(): Redis {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
}
