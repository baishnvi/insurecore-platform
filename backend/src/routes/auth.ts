import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { appendStandaloneAudit } from '../audit/audit.js';
import { env, isTest } from '../config/env.js';
import { authenticate } from '../auth/middleware.js';
import {
  loadUserById,
  login,
  logoutSession,
  refreshCookieOptions,
  refreshSession,
  register,
} from '../auth/service.js';
import { AppError } from '../http/errors.js';
import { sendData } from '../http/respond.js';
import { parse } from '../http/validation.js';
import { sha256 } from '../lib/crypto.js';

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(200),
});

const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z
    .string()
    .min(12)
    .max(200)
    .regex(/[a-z]/, 'Must include a lowercase letter')
    .regex(/[A-Z]/, 'Must include an uppercase letter')
    .regex(/[0-9]/, 'Must include a number')
    .regex(/[^A-Za-z0-9]/, 'Must include a symbol'),
  fullName: z.string().min(2).max(200),
  phone: z.string().min(7).max(30).optional(),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const authLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts; retry later',
    },
  },
});

function sessionMeta(req: import('express').Request) {
  return {
    ipHash: req.ip ? sha256(req.ip) : undefined,
    userAgent: req.headers['user-agent']?.slice(0, 300),
    requestId: req.requestId,
  };
}

function setRefreshCookie(res: import('express').Response, token: string): void {
  res.cookie(env.AUTH_COOKIE_NAME, token, refreshCookieOptions());
}

function clearRefreshCookie(res: import('express').Response): void {
  res.clearCookie(env.AUTH_COOKIE_NAME, { ...refreshCookieOptions(), maxAge: undefined });
}

export const authRouter = Router();

authRouter.post('/register', authLimiter, async (req, res) => {
  const body = parse(registerSchema, req.body);
  const session = await register(body, sessionMeta(req));
  setRefreshCookie(res, session.refreshToken);
  sendData(
    req,
    res,
    {
      accessToken: session.accessToken,
      expiresIn: env.JWT_ACCESS_TTL_SECONDS,
      user: session.user,
    },
    201,
  );
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const body = parse(loginSchema, req.body);
  try {
    const session = await login(body.email, body.password, sessionMeta(req));
    setRefreshCookie(res, session.refreshToken);
    sendData(req, res, {
      accessToken: session.accessToken,
      expiresIn: env.JWT_ACCESS_TTL_SECONDS,
      user: session.user,
    });
  } catch (err) {
    if (err instanceof AppError && err.code === 'UNAUTHENTICATED') {
      await appendStandaloneAudit({
        action: 'auth.login_failed',
        resourceType: 'user',
        requestId: req.requestId,
        metadata: { emailHash: sha256(body.email.toLowerCase()) },
      }).catch(() => undefined);
    }
    throw err;
  }
});

authRouter.post('/refresh', async (req, res) => {
  const token = req.cookies?.[env.AUTH_COOKIE_NAME] as string | undefined;
  if (!token) throw new AppError('UNAUTHENTICATED', 'Refresh token cookie missing');
  const session = await refreshSession(token, sessionMeta(req));
  setRefreshCookie(res, session.refreshToken);
  sendData(req, res, {
    accessToken: session.accessToken,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    user: session.user,
  });
});

authRouter.post('/logout', async (req, res) => {
  const token = req.cookies?.[env.AUTH_COOKIE_NAME] as string | undefined;
  await logoutSession(token, { requestId: req.requestId, actorId: req.auth?.id });
  clearRefreshCookie(res);
  sendData(req, res, { loggedOut: true });
});

authRouter.get('/me', authenticate, async (req, res) => {
  const user = await loadUserById(req.auth!.id);
  if (!user) throw new AppError('NOT_FOUND', 'User not found');
  sendData(req, res, user);
});
