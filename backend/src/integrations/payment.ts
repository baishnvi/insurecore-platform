import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../http/errors.js';
import { hmacSha256, sha256 } from '../lib/crypto.js';

export interface PaymentRequest {
  settlementId: string;
  claimId: string;
  amount: string;
  currency: 'USD';
  idempotencyKey: string;
}

export interface PaymentResult {
  provider: string;
  providerRef: string;
  status: 'succeeded';
  raw?: Record<string, unknown>;
}

export interface PaymentClient {
  createPayout(input: PaymentRequest): Promise<PaymentResult>;
}

const successSchema = z.object({
  providerRef: z.string().min(1),
  status: z.literal('succeeded'),
});

export function createInProcessPaymentClient(): PaymentClient {
  return {
    async createPayout(input) {
      return {
        provider: 'inprocess-sandbox',
        providerRef: `pay_${sha256(`${input.settlementId}:${input.idempotencyKey}`).slice(0, 24)}`,
        status: 'succeeded',
      };
    },
  };
}

export function createHttpPaymentClient(baseUrl = env.PAYMENT_API_BASE_URL): PaymentClient {
  return {
    async createPayout(input) {
      const body = JSON.stringify(input);
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const signature = hmacSha256(env.PAYMENT_API_KEY, `${timestamp}.${body}`);
      let response: Response;
      try {
        response = await fetch(`${baseUrl.replace(/\/+$/, '')}/payments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': input.idempotencyKey,
            'X-Timestamp': timestamp,
            'X-Signature': signature,
          },
          body,
          signal: AbortSignal.timeout(env.PAYMENT_TIMEOUT_MS),
        });
      } catch {
        throw new AppError('PAYMENT_FAILED', 'Payment provider is unavailable');
      }
      if (!response.ok) {
        throw new AppError('PAYMENT_FAILED', 'Payment provider rejected the payout');
      }
      const parsed = successSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) {
        throw new AppError('PAYMENT_FAILED', 'Payment provider returned an invalid response');
      }
      return { provider: 'sandbox', providerRef: parsed.data.providerRef, status: 'succeeded' };
    },
  };
}

export function createPaymentClient(): PaymentClient {
  return env.PAYMENT_PROVIDER === 'sandbox'
    ? createHttpPaymentClient()
    : createInProcessPaymentClient();
}

export function paymentCallbackSignature(payload: string): string {
  return hmacSha256(env.PAYMENT_WEBHOOK_SECRET, payload);
}
