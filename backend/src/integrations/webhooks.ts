import { env } from '../config/env.js';
import { hmacSha256, safeEqualHex } from '../lib/crypto.js';

export interface WebhookVerificationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Verifies `X-Webhook-Signature: t=<unix>,v1=<hex hmac>` over `${t}.${rawBody}`.
 * Rejects stale timestamps to prevent replay of captured webhooks.
 */
export function verifyWebhookSignature(
  rawBody: Buffer | string,
  header: string | undefined,
  secret: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): WebhookVerificationResult {
  if (!header) return { valid: false, reason: 'missing signature' };
  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const [key, value] = part.trim().split('=');
      return [key, value];
    }),
  );
  if (!parts.t || !parts.v1) return { valid: false, reason: 'malformed signature' };
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp)) return { valid: false, reason: 'malformed timestamp' };
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { valid: false, reason: 'timestamp outside tolerance' };
  }
  const expected = hmacSha256(secret, `${parts.t}.${rawBody.toString()}`);
  if (!safeEqualHex(expected, parts.v1)) return { valid: false, reason: 'signature mismatch' };
  return { valid: true };
}

export function signWebhook(rawBody: string, secret: string, timestamp?: number): string {
  const t = timestamp ?? Math.floor(Date.now() / 1000);
  return `t=${t},v1=${hmacSha256(secret, `${t}.${rawBody}`)}`;
}

export function verifyPaymentWebhook(
  rawBody: Buffer | string,
  header: string | undefined,
): WebhookVerificationResult {
  return verifyWebhookSignature(rawBody, header, env.PAYMENT_WEBHOOK_SECRET);
}

export function verifyNotificationWebhook(
  rawBody: Buffer | string,
  header: string | undefined,
): WebhookVerificationResult {
  return verifyWebhookSignature(rawBody, header, env.NOTIFICATION_WEBHOOK_SECRET);
}
