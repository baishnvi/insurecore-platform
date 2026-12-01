import { env } from '../config/env.js';
import { hmacSha256 } from '../lib/crypto.js';

export interface Notification {
  channel: 'email' | 'sms';
  to: string;
  template: string;
  data: Record<string, unknown>;
}

export interface NotificationClient {
  send(notification: Notification): Promise<void>;
}

export function createInProcessNotificationClient(): NotificationClient {
  return {
    async send() {
      // Sandbox: intentionally discards payload; never logs recipient PII.
    },
  };
}

export function createHttpNotificationClient(baseUrl = env.NOTIFICATION_API_BASE_URL): NotificationClient {
  return {
    async send(notification) {
      const body = JSON.stringify(notification);
      const signature = hmacSha256(env.NOTIFICATION_API_KEY, body);
      let lastError: unknown;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/notifications`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Signature': signature,
              'Idempotency-Key': `${notification.template}:${notification.to}:${attempt === 1 ? 'a' : attempt}`,
            },
            body,
            signal: AbortSignal.timeout(env.NOTIFICATION_TIMEOUT_MS),
          });
          if (!response.ok) throw new Error(`notification status ${response.status}`);
          return;
        } catch (err) {
          lastError = err;
          await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
        }
      }
      throw lastError;
    },
  };
}

export function createNotificationClient(): NotificationClient {
  return env.PAYMENT_PROVIDER === 'sandbox'
    ? createHttpNotificationClient()
    : createInProcessNotificationClient();
}
