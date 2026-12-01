import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { shutdownServer } from './lifecycle.js';
import { logger } from './observability/logger.js';

const app = createApp();
const server = http.createServer(app);

server.on('error', (err) => {
  logger.fatal({ err }, 'http server failed');
  process.exitCode = 1;
});

server.listen(env.PORT, '0.0.0.0', () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'insurecore-api listening');
});

let shuttingDown = false;

async function handleSignal(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await shutdownServer(server, signal);
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'graceful shutdown failed');
    process.exit(1);
  }
}

process.on('SIGTERM', (signal) => {
  void handleSignal(signal);
});
process.on('SIGINT', (signal) => {
  void handleSignal(signal);
});

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception; exiting');
  void handleSignal('SIGTERM');
});
