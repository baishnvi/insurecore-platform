/* eslint-disable @typescript-eslint/no-namespace */
import { z } from 'zod';
import { AppError } from '../http/errors.js';

export const roleSchema = z.enum([
  'policyholder',
  'agent',
  'underwriter',
  'claims_officer',
  'finance_officer',
  'admin',
]);
export type Role = z.infer<typeof roleSchema>;

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  roles: Role[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthUser;
      rawBody?: Buffer;
    }
  }
}

export function hasRole(user: AuthUser, role: Role): boolean {
  return user.roles.includes(role);
}

export function isStaff(user: AuthUser): boolean {
  return user.roles.some((role) => role !== 'policyholder');
}

export function isAdmin(user: AuthUser): boolean {
  return hasRole(user, 'admin');
}

export function canManageCustomers(user: AuthUser): boolean {
  return isAdmin(user) || hasRole(user, 'agent');
}

export function requireRole(user: AuthUser | undefined, ...allowed: Role[]): AuthUser {
  if (!user) throw new AppError('UNAUTHENTICATED', 'Authentication required');
  if (isAdmin(user)) return user;
  if (!allowed.some((role) => user.roles.includes(role))) {
    throw new AppError('FORBIDDEN', 'You do not have permission to perform this action');
  }
  return user;
}

export function assertOwnerOrStaff(user: AuthUser, ownerId: string): void {
  if (user.id === ownerId || isStaff(user)) return;
  throw new AppError('FORBIDDEN', 'You do not have access to this record');
}

export function assertNotSelfDealing(user: AuthUser, otherId: string, message: string): void {
  if (user.id === otherId) throw new AppError('FORBIDDEN', message);
}
