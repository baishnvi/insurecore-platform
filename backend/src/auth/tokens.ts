import { SignJWT, jwtVerify } from 'jose';
import { env } from '../config/env.js';
import type { Role } from './types.js';

const accessSecret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export interface AccessTokenClaims {
  sub: string;
  email: string;
  fullName: string;
  roles: Role[];
  typ: 'access';
}

export async function signAccessToken(claims: Omit<AccessTokenClaims, 'typ'>): Promise<string> {
  return new SignJWT({ ...claims, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${env.JWT_ACCESS_TTL_SECONDS}s`)
    .sign(accessSecret);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const { payload } = await jwtVerify(token, accessSecret, {
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    algorithms: ['HS256'],
  });
  if (payload.typ !== 'access' || typeof payload.sub !== 'string') {
    throw new Error('Invalid token type');
  }
  if (
    typeof payload.email !== 'string' ||
    typeof payload.fullName !== 'string' ||
    !Array.isArray(payload.roles)
  ) {
    throw new Error('Invalid token claims');
  }
  return {
    sub: payload.sub,
    email: payload.email,
    fullName: payload.fullName,
    roles: payload.roles as Role[],
    typ: 'access',
  };
}
