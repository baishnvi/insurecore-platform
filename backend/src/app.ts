import type { IncomingMessage } from 'node:http';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { corsOrigins, env } from './config/env.js';
import { AppError, errorHandler, notFoundHandler } from './http/errors.js';
import { requestIdMiddleware } from './http/request-id.js';
import { logger } from './observability/logger.js';
import { healthRouter } from './routes/health.js';

type RequestWithId = IncomingMessage & { requestId?: string };

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // same-origin, curl and server-to-server calls
  return corsOrigins.includes('*') || corsOrigins.includes(origin);
}

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  if (env.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  // Correlation IDs first so every subsequent log/error carries them.
  app.use(requestIdMiddleware);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as RequestWithId).requestId ?? 'unknown',
      customProps: (req) => ({ requestId: (req as RequestWithId).requestId }),
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      serializers: {
        req: (req) => ({ method: req.method, url: req.url, id: req.id }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError('FORBIDDEN', 'Origin is not allowed by CORS policy'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Authorization',
        'Content-Type',
        'X-Request-Id',
        'Idempotency-Key',
        'If-Match',
      ],
      exposedHeaders: ['X-Request-Id', 'X-Idempotent-Replay'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  app.use(env.API_BASE_PATH, healthRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
