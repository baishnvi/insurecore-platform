import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { isProduction } from '../config/env.js';
import { logger } from '../observability/logger.js';

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PRECONDITION_FAILED'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'PRODUCT_NOT_FOUND'
  | 'CUSTOMER_NOT_FOUND'
  | 'QUOTE_NOT_FOUND'
  | 'QUOTE_NOT_ACCEPTABLE'
  | 'QUOTE_EXPIRED'
  | 'UNDERWRITING_NOT_ALLOWED'
  | 'POLICY_NOT_FOUND'
  | 'POLICY_NOT_ACTIVE'
  | 'ENDORSEMENT_NOT_APPLICABLE'
  | 'RENEWAL_NOT_APPLICABLE'
  | 'CLAIM_NOT_FOUND'
  | 'CLAIM_NOT_ELIGIBLE'
  | 'DUPLICATE_CLAIM'
  | 'CLAIM_NOT_REVIEWABLE'
  | 'CLAIM_ALREADY_DECIDED'
  | 'DECISION_NOT_FOUND'
  | 'APPEAL_NOT_FOUND'
  | 'APPEAL_WINDOW_CLOSED'
  | 'APPEAL_NOT_ALLOWED'
  | 'SETTLEMENT_NOT_ALLOWED'
  | 'CLAIM_ALREADY_SETTLED'
  | 'PAYMENT_FAILED'
  | 'DOCUMENT_NOT_FOUND'
  | 'DOCUMENT_FORBIDDEN'
  | 'DOCUMENT_INVALID'
  | 'DOCUMENT_NOT_SCANNED'
  | 'IDEMPOTENCY_REQUIRED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'USER_NOT_FOUND'
  | 'INTERNAL_ERROR';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
  PRODUCT_NOT_FOUND: 404,
  CUSTOMER_NOT_FOUND: 404,
  QUOTE_NOT_FOUND: 404,
  QUOTE_NOT_ACCEPTABLE: 409,
  QUOTE_EXPIRED: 409,
  UNDERWRITING_NOT_ALLOWED: 409,
  POLICY_NOT_FOUND: 404,
  POLICY_NOT_ACTIVE: 409,
  ENDORSEMENT_NOT_APPLICABLE: 409,
  RENEWAL_NOT_APPLICABLE: 409,
  CLAIM_NOT_FOUND: 404,
  CLAIM_NOT_ELIGIBLE: 422,
  DUPLICATE_CLAIM: 409,
  CLAIM_NOT_REVIEWABLE: 409,
  CLAIM_ALREADY_DECIDED: 409,
  DECISION_NOT_FOUND: 404,
  APPEAL_NOT_FOUND: 404,
  APPEAL_WINDOW_CLOSED: 409,
  APPEAL_NOT_ALLOWED: 403,
  SETTLEMENT_NOT_ALLOWED: 409,
  CLAIM_ALREADY_SETTLED: 409,
  PAYMENT_FAILED: 502,
  DOCUMENT_NOT_FOUND: 404,
  DOCUMENT_FORBIDDEN: 403,
  DOCUMENT_INVALID: 422,
  DOCUMENT_NOT_SCANNED: 409,
  IDEMPOTENCY_REQUIRED: 400,
  IDEMPOTENCY_CONFLICT: 409,
  USER_NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
};

export interface ErrorDetail {
  path?: string;
  message: string;
  code?: string;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(
    code: ErrorCode,
    message: string,
    options: { details?: unknown; cause?: unknown } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = STATUS_BY_CODE[code];
    this.details = options.details;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

function writeError(
  res: Response,
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): void {
  const body: ErrorResponseBody = { error: { code, message, requestId } };
  if (details !== undefined) {
    body.error.details = details;
  }
  res.status(status).json(body);
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError('NOT_FOUND', `Route ${req.method} ${req.path} was not found`));
}

export function createErrorHandler(loggerInstance: Logger = logger) {
  return function errorHandler(
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
  ): void {
    const requestId = req.requestId ?? 'unknown';

    if (res.headersSent) {
      return;
    }

    if (err instanceof AppError) {
      if (!isProduction && err.statusCode >= 500) {
        loggerInstance.error({ err, requestId }, 'application error');
      }
      writeError(res, err.statusCode, err.code, err.message, requestId, err.details);
      return;
    }

    if (err instanceof ZodError) {
      const details: ErrorDetail[] = err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
        code: issue.code,
      }));
      writeError(res, 422, 'VALIDATION_ERROR', 'Request validation failed', requestId, details);
      return;
    }

    // body-parser errors carry a status; map without leaking internals.
    if (typeof err === 'object' && err !== null && 'type' in err) {
      const typed = err as { type?: string; status?: number };
      if (typed.type === 'entity.parse.failed') {
        writeError(res, 400, 'BAD_REQUEST', 'Malformed JSON request body', requestId);
        return;
      }
      if (typed.type === 'entity.too.large') {
        writeError(res, 413, 'BAD_REQUEST', 'Request body is too large', requestId);
        return;
      }
    }

    loggerInstance.error({ err, requestId }, 'unhandled request error');
    writeError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred', requestId);
  };
}

export const errorHandler = createErrorHandler();
