import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../http/errors.js';
import { verifyAccessToken } from './tokens.js';
import type { AuthUser } from './types.js';

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new AppError('UNAUTHENTICATED', 'Bearer access token required');
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) throw new AppError('UNAUTHENTICATED', 'Bearer access token required');

    const claims = await verifyAccessToken(token);
    const user: AuthUser = {
      id: claims.sub,
      email: claims.email,
      fullName: claims.fullName,
      roles: claims.roles,
    };
    req.auth = user;
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError('UNAUTHENTICATED', 'Invalid or expired access token'));
  }
}
