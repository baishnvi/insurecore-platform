import type { Server } from 'node:http';
import { logger } from './observability/logger.js';

export interface ShutdownHook {
  name: string;
  run: () => Promise<void> | void;
}

const hooks: ShutdownHook[] = [];

/** Register cleanup for pools, queues and background workers. */
export function onShutdown(hook: ShutdownHook): void {
  hooks.push(hook);
}

export function clearShutdownHooks(): void {
  hooks.length = 0;
}

export async function runShutdownHooks(): Promise<void> {
  for (const hook of hooks.reverse()) {
    try {
      await hook.run();
    } catch (err) {
      logger.error({ err, hook: hook.name }, 'shutdown hook failed');
    }
  }
}

export async function shutdownServer(server: Server, signal: string): Promise<void> {
  logger.info({ signal }, 'graceful shutdown started');

  await new Promise<void>((resolve) => {
    const forceTimer = setTimeout(() => {
      logger.error('graceful shutdown timed out; forcing exit');
      resolve();
    }, 10_000);
    forceTimer.unref();

    server.close(() => {
      clearTimeout(forceTimer);
      resolve();
    });
  });

  await runShutdownHooks();
  logger.info('graceful shutdown complete');
}
