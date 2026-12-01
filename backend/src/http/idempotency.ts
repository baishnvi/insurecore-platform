import type { Request } from 'express';
import { AppError } from './errors.js';
import { idempotencyKeySchema } from './validation.js';

/**
 * Mutating money-moving endpoints require an Idempotency-Key header. The key is
 * persisted with a UNIQUE constraint in the target table, so a replay returns
 * the original result instead of performing the action twice.
 */
export function requireIdempotencyKey(req: Request): string {
  const header = req.headers['idempotency-key'];
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) {
    throw new AppError(
      'IDEMPOTENCY_REQUIRED',
      'Idempotency-Key header is required for this operation',
    );
  }
  const parsed = idempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('IDEMPOTENCY_REQUIRED', 'Idempotency-Key header is malformed');
  }
  return parsed.data;
}
