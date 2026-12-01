import { Router, raw } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { requireRole } from '../auth/types.js';
import { env } from '../config/env.js';
import { handlePaymentWebhook } from '../domain/settlements.js';
import { AppError } from '../http/errors.js';
import { sendData } from '../http/respond.js';
import { parse } from '../http/validation.js';
import { verifyPaymentWebhook } from '../integrations/webhooks.js';

const paymentWebhookSchema = z.object({
  eventId: z.string().min(3).max(120),
  providerRef: z.string().min(3).max(200),
  status: z.enum(['succeeded', 'failed']),
  failureCode: z.string().max(80).optional(),
});

/**
 * Payment provider callbacks. Mounted before the JSON body parser so the exact
 * bytes can be HMAC-verified before parsing.
 */
export const webhooksRouter = Router();

webhooksRouter.post(
  '/payments',
  raw({ type: 'application/json', limit: '256kb' }),
  async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const verification = verifyPaymentWebhook(
      rawBody,
      req.headers['x-webhook-signature'] as string | undefined,
    );
    if (!verification.valid) {
      throw new AppError('UNAUTHENTICATED', 'Invalid webhook signature');
    }
    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppError('BAD_REQUEST', 'Webhook payload is not valid JSON');
    }
    const payload = parse(paymentWebhookSchema, json);
    const result = await handlePaymentWebhook(payload, 'sandbox', req.requestId);
    sendData(req, res, { received: true, applied: result.applied });
  },
);

export const analyticsRouter = Router();
analyticsRouter.use(authenticate);

async function proxy(path: string, requestId: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${env.PRICING_SERVICE_URL.replace(/\/+$/, '')}${path}`, {
      headers: {
        'X-Service-Token': env.ANALYTICS_SERVICE_TOKEN,
        'X-Request-Id': requestId,
      },
      signal: AbortSignal.timeout(env.PRICING_TIMEOUT_MS),
    });
  } catch {
    throw new AppError('SERVICE_UNAVAILABLE', 'Analytics service is unavailable');
  }
  if (!response.ok) {
    throw new AppError('SERVICE_UNAVAILABLE', 'Analytics service could not answer');
  }
  const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
  if (!body || body.data === undefined) {
    throw new AppError('SERVICE_UNAVAILABLE', 'Analytics service returned an invalid response');
  }
  return body.data;
}

analyticsRouter.get('/portfolio', async (req, res) => {
  requireRole(req.auth, 'underwriter', 'finance_officer', 'admin');
  sendData(req, res, await proxy('/reports/portfolio', req.requestId ?? 'unknown'));
});

analyticsRouter.get('/claims', async (req, res) => {
  requireRole(req.auth, 'claims_officer', 'underwriter', 'finance_officer');
  sendData(req, res, await proxy('/reports/claims', req.requestId ?? 'unknown'));
});

analyticsRouter.get('/underwriting', async (req, res) => {
  requireRole(req.auth, 'underwriter', 'admin');
  sendData(req, res, await proxy('/reports/underwriting', req.requestId ?? 'unknown'));
});
