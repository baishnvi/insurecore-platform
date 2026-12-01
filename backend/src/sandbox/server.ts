import { createHmac, randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import { env } from '../config/env.js';
import { logger } from '../observability/logger.js';

/**
 * Sandbox payment + notification provider. It is intentionally small and
 * deterministic so the platform's outbound integration can be exercised
 * end-to-end without a real payment processor. Requests must be HMAC-signed.
 */

function verifySignature(secret: string, timestamp: string | undefined, body: string, signature: string | undefined) {
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return diff === 0;
}

const app = express();
app.disable('x-powered-by');
app.use(cookieParser());
app.use(express.json({ limit: '256kb' }));

const payments = new Map<string, { providerRef: string; amount: string; status: string }>();

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'insurecore-sandbox' });
});

app.post('/payments', (req, res) => {
  const signature = req.headers['x-signature'] as string | undefined;
  const timestamp = req.headers['x-timestamp'] as string | undefined;
  if (!verifySignature(env.PAYMENT_API_KEY, timestamp, JSON.stringify(req.body), signature)) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid signature' } });
    return;
  }
  const idempotencyKey = req.headers['idempotency-key'] as string | undefined;
  if (!idempotencyKey) {
    res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Idempotency-Key required' } });
    return;
  }
  const existing = payments.get(idempotencyKey);
  if (existing) {
    res.json({ providerRef: existing.providerRef, status: existing.status });
    return;
  }
  const providerRef = `sbx_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  const amount = String((req.body as { amount?: string }).amount ?? '0.00');
  if (Number(amount) <= 0) {
    res.status(422).json({ error: { code: 'PAYMENT_FAILED', message: 'Amount must be positive' } });
    return;
  }
  payments.set(idempotencyKey, { providerRef, amount, status: 'succeeded' });
  res.status(201).json({ providerRef, status: 'succeeded' });
});

app.post('/notifications', (req, res) => {
  const signature = req.headers['x-signature'] as string | undefined;
  const expected = createHmac('sha256', env.NOTIFICATION_API_KEY)
    .update(JSON.stringify(req.body))
    .digest('hex');
  if (!signature || signature !== expected) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid signature' } });
    return;
  }
  res.status(202).json({ accepted: true });
});

const server = app.listen(env.SANDBOX_PORT, () => {
  logger.info({ port: env.SANDBOX_PORT }, 'sandbox provider listening');
});

function shutdown(): void {
  server.close(() => process.exit(0));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
