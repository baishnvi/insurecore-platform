import 'express';

declare global {
  namespace Express {
    interface Request {
      /** Correlation ID assigned by requestIdMiddleware. */
      requestId: string;
    }
  }
}

export {};
