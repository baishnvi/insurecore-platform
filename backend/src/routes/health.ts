import { APP_VERSION } from '../version.js';
import { env } from '../config/env.js';
import { runReadinessChecks } from '../readiness.js';
import { sendData } from '../http/respond.js';
import { Router } from 'express';

export const healthRouter = Router();

const startedAt = Date.now();

healthRouter.get('/health', (req, res) => {
  sendData(req, res, {
    status: 'ok',
    service: env.SERVICE_NAME,
    version: APP_VERSION,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get('/ready', async (req, res) => {
  const result = await runReadinessChecks();
  sendData(
    req,
    res,
    { status: result.ready ? 'ready' : 'not_ready', checks: result.checks },
    result.ready ? 200 : 503,
  );
});
