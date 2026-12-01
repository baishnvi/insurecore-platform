import type { IncomingMessage } from 'node:http';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { corsOrigins, env } from './config/env.js';
import { AppError, errorHandler, notFoundHandler } from './http/errors.js';
import { requestIdMiddleware } from './http/request-id.js';
import { logger } from './observability/logger.js';
import { authRouter } from './routes/auth.js';
import { auditRouter } from './routes/audit.js';
import { appealsRouter, claimsRouter, documentsRouter } from './routes/claims.js';
import { healthRouter } from './routes/health.js';
import { policiesRouter } from './routes/policies.js';
import { productsRouter } from './routes/products.js';
import { quotesRouter } from './routes/quotes.js';
import { settlementsRouter } from './routes/settlements.js';
import { usersRouter } from './routes/users.js';
import { analyticsRouter, webhooksRouter } from './routes/webhooks.js';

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
  // Webhooks verify an HMAC over the raw bytes, so this router must be mounted
  // before the global JSON parser. It declares its own raw body parser.
  app.use(`${env.API_BASE_PATH}/webhooks`, webhooksRouter);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  app.use(env.API_BASE_PATH, healthRouter);
  // Orchestrators (Docker/Kubernetes) probe unversioned paths; keep both forms.
  app.use(healthRouter);
  app.use(`${env.API_BASE_PATH}/auth`, authRouter);
  app.use(`${env.API_BASE_PATH}/users`, usersRouter);
  app.use(`${env.API_BASE_PATH}/products`, productsRouter);
  app.use(`${env.API_BASE_PATH}/quotes`, quotesRouter);
  app.use(`${env.API_BASE_PATH}/policies`, policiesRouter);
  app.use(`${env.API_BASE_PATH}/claims`, claimsRouter);
  app.use(`${env.API_BASE_PATH}/appeals`, appealsRouter);
  app.use(`${env.API_BASE_PATH}/documents`, documentsRouter);
  app.use(`${env.API_BASE_PATH}/settlements`, settlementsRouter);
  app.use(`${env.API_BASE_PATH}/analytics`, analyticsRouter);
  app.use(`${env.API_BASE_PATH}/audit`, auditRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
