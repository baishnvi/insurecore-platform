import { randomUUID } from 'node:crypto';
import { hash as argonHash, verify as argonVerify, Algorithm } from '@node-rs/argon2';
import type { PoolClient } from 'pg';
import { appendAudit } from '../audit/audit.js';
import { env } from '../config/env.js';
import { getPool, withTransaction, type Queryable } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { decryptSensitive, hashToken, maskLast4, randomToken } from '../lib/crypto.js';
import type { Role } from './types.js';
import { signAccessToken } from './tokens.js';

const ARGON_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  dummyHashPromise ??= argonHash('timing-defense-not-a-real-password', ARGON_OPTIONS);
  return dummyHashPromise;
}

export async function hashPassword(password: string): Promise<string> {
  return argonHash(password, ARGON_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await argonVerify(passwordHash, password);
  } catch {
    return false;
  }
}

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  password_hash: string;
  status: string;
  roles: Role[];
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  roles: Role[];
  status: string;
  profile?: {
    phone: string | null;
    dateOfBirth: string | null;
    nationalId: string | null;
    bankAccount: string | null;
  };
}

async function loadUser(email: string): Promise<UserRow | null> {
  const result = await getPool().query<UserRow>(
    `SELECT u.id, u.email, u.full_name, u.password_hash, u.status,
            COALESCE(array_agg(ur.role_code ORDER BY ur.role_code)
              FILTER (WHERE ur.role_code IS NOT NULL), '{}') AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
      WHERE u.email = $1
      GROUP BY u.id`,
    [email],
  );
  return result.rows[0] ?? null;
}

export async function loadUserById(id: string, db: Queryable = getPool()): Promise<PublicUser | null> {
  const result = await db.query<
    UserRow & { phone: string | null; dob: string | null; national_id_encrypted: string | null; bank_account_encrypted: string | null }
  >(
    `SELECT u.id, u.email, u.full_name, u.password_hash, u.status,
            COALESCE(array_agg(ur.role_code ORDER BY ur.role_code)
              FILTER (WHERE ur.role_code IS NOT NULL), '{}') AS roles,
            p.phone, p.date_of_birth::text AS dob,
            p.national_id_encrypted, p.bank_account_encrypted
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN customer_profiles p ON p.user_id = u.id
      WHERE u.id = $1
      GROUP BY u.id, p.phone, p.date_of_birth, p.national_id_encrypted, p.bank_account_encrypted`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;

  let nationalId: string | null = null;
  let bankAccount: string | null = null;
  try {
    nationalId = row.national_id_encrypted
      ? maskLast4(decryptSensitive(row.national_id_encrypted))
      : null;
    bankAccount = row.bank_account_encrypted
      ? maskLast4(decryptSensitive(row.bank_account_encrypted))
      : null;
  } catch {
    nationalId = null;
    bankAccount = null;
  }

  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    roles: row.roles,
    status: row.status,
    profile: {
      phone: row.phone ? maskLast4(row.phone) : null,
      dateOfBirth: row.dob,
      nationalId,
      bankAccount,
    },
  };
}

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: PublicUser;
}

async function createRefreshToken(
  client: PoolClient,
  userId: string,
  familyId: string,
  meta: { ipHash?: string; userAgent?: string },
): Promise<{ token: string; expiresAt: Date; id: string }> {
  const token = randomToken();
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_SECONDS * 1000);
  await client.query(
    `INSERT INTO refresh_tokens
       (id, user_id, family_id, token_hash, expires_at, created_ip_hash, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, userId, familyId, hashToken(token), expiresAt, meta.ipHash ?? null, meta.userAgent ?? null],
  );
  return { token, expiresAt, id };
}

async function issueSession(
  client: PoolClient,
  user: PublicUser,
  familyId: string,
  meta: { ipHash?: string; userAgent?: string },
): Promise<SessionResult> {
  const accessToken = await signAccessToken({
    sub: user.id,
    email: user.email,
    fullName: user.fullName,
    roles: user.roles,
  });
  const refresh = await createRefreshToken(client, user.id, familyId, meta);
  return {
    accessToken,
    refreshToken: refresh.token,
    refreshExpiresAt: refresh.expiresAt,
    user,
  };
}

export async function login(
  email: string,
  password: string,
  meta: { ipHash?: string; userAgent?: string; requestId?: string },
): Promise<SessionResult> {
  const user = await loadUser(email.toLowerCase());
  const valid = user
    ? await verifyPassword(user.password_hash, password)
    : (await argonVerify(await dummyHash(), password).catch(() => false), false);

  if (!user || !valid) {
    throw new AppError('UNAUTHENTICATED', 'Invalid email or password');
  }
  if (user.status !== 'active') {
    throw new AppError('FORBIDDEN', 'Account is not active');
  }

  const publicUser = await loadUserById(user.id);
  if (!publicUser) throw new AppError('UNAUTHENTICATED', 'Invalid email or password');

  return withTransaction(async (client) => {
    const familyId = randomUUID();
    const session = await issueSession(client, publicUser, familyId, meta);
    await appendAudit(client, {
      actorId: user.id,
      actorRole: publicUser.roles.join(','),
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      requestId: meta.requestId,
      metadata: { familyId },
    });
    return session;
  });
}

export async function register(
  input: {
    email: string;
    password: string;
    fullName: string;
    phone?: string;
    dateOfBirth?: string;
  },
  meta: { ipHash?: string; userAgent?: string; requestId?: string },
): Promise<SessionResult> {
  const passwordHash = await hashPassword(input.password);

  return withTransaction(async (client) => {
    const existing = await client.query('SELECT 1 FROM users WHERE email = $1', [
      input.email.toLowerCase(),
    ]);
    if (existing.rowCount) {
      throw new AppError('CONFLICT', 'An account with this email already exists');
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name)
       VALUES ($1,$2,$3) RETURNING id`,
      [input.email.toLowerCase(), passwordHash, input.fullName],
    );
    const userId = inserted.rows[0]!.id;
    await client.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'policyholder')`, [
      userId,
    ]);
    await client.query(
      `INSERT INTO customer_profiles (user_id, phone, date_of_birth) VALUES ($1,$2,$3)`,
      [userId, input.phone ?? null, input.dateOfBirth ?? null],
    );
    const user = await loadUserById(userId, client);
    if (!user) throw new Error('Registered user not found');

    const session = await issueSession(client, user, randomUUID(), meta);
    await appendAudit(client, {
      actorId: userId,
      actorRole: 'policyholder',
      action: 'auth.register',
      resourceType: 'user',
      resourceId: userId,
      requestId: meta.requestId,
      after: { email: user.email, fullName: user.fullName },
    });
    return session;
  });
}

export async function refreshSession(
  rawToken: string,
  meta: { ipHash?: string; userAgent?: string; requestId?: string },
): Promise<SessionResult> {
  const tokenHash = hashToken(rawToken);

  // Reuse detection must survive the transaction: a revoked token revokes the
  // whole family, commits that revocation, and only then surfaces the 401.
  const outcome = await withTransaction(async (client) => {
    const found = await client.query<{
      id: string;
      user_id: string;
      family_id: string;
      revoked_at: Date | null;
      expires_at: Date;
    }>(
      `SELECT id, user_id, family_id, revoked_at, expires_at
         FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
      [tokenHash],
    );
    const row = found.rows[0];
    if (!row) return { kind: 'invalid' as const };

    if (row.revoked_at) {
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now()
          WHERE family_id = $1 AND revoked_at IS NULL`,
        [row.family_id],
      );
      return { kind: 'revoked' as const };
    }
    if (row.expires_at.getTime() <= Date.now()) {
      throw new AppError('UNAUTHENTICATED', 'Refresh token has expired');
    }

    const user = await loadUserById(row.user_id, client);
    if (!user || user.status !== 'active') {
      throw new AppError('UNAUTHENTICATED', 'Account is not active');
    }

    const newToken = await createRefreshToken(client, row.user_id, row.family_id, meta);
    await client.query(
      `UPDATE refresh_tokens
          SET revoked_at = now(), replaced_by_token_id = $2
        WHERE id = $1`,
      [row.id, newToken.id],
    );
    const accessToken = await signAccessToken({
      sub: user.id,
      email: user.email,
      fullName: user.fullName,
      roles: user.roles,
    });
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'auth.refresh',
      resourceType: 'refresh_token',
      resourceId: newToken.id,
      requestId: meta.requestId,
      metadata: { familyId: row.family_id },
    });
    return {
      kind: 'rotated' as const,
      session: {
        accessToken,
        refreshToken: newToken.token,
        refreshExpiresAt: newToken.expiresAt,
        user,
      },
    };
  });

  if (outcome.kind === 'invalid') throw new AppError('UNAUTHENTICATED', 'Invalid refresh token');
  if (outcome.kind === 'revoked') {
    throw new AppError('UNAUTHENTICATED', 'Refresh token has been revoked');
  }
  return outcome.session;
}

export async function logoutSession(
  rawToken: string | undefined,
  meta: { requestId?: string; actorId?: string },
): Promise<void> {
  if (!rawToken) return;
  await withTransaction(async (client) => {
    const found = await client.query<{ id: string; family_id: string; user_id: string }>(
      `SELECT id, family_id, user_id FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
      [hashToken(rawToken)],
    );
    const row = found.rows[0];
    if (!row) return;
    await client.query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE family_id = $1 AND revoked_at IS NULL`,
      [row.family_id],
    );
    await appendAudit(client, {
      actorId: meta.actorId ?? row.user_id,
      action: 'auth.logout',
      resourceType: 'refresh_token',
      resourceId: row.id,
      requestId: meta.requestId,
      metadata: { familyId: row.family_id },
    });
  });
}

export function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.AUTH_COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/api/v1/auth',
    maxAge: env.JWT_REFRESH_TTL_SECONDS * 1000,
  };
}
