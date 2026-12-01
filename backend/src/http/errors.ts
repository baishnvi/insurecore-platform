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
