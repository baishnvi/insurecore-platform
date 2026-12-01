import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { requireRole } from '../auth/types.js';
import { hashPassword, loadUserById } from '../auth/service.js';
import { appendAudit } from '../audit/audit.js';
import { getPool, withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { sendData, sendPaginated } from '../http/respond.js';
import { paginationSchema, parse, uuidSchema } from '../http/validation.js';
import { decryptSensitive, encryptSensitive, maskLast4 } from '../lib/crypto.js';

const listQuerySchema = paginationSchema.extend({
  role: z.string().max(30).optional(),
  q: z.string().max(120).optional(),
});

const updateProfileSchema = z.object({
  fullName: z.string().min(2).max(200).optional(),
  phone: z.string().min(7).max(30).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  nationalId: z.string().min(5).max(40).optional(),
  bankAccount: z.string().min(5).max(40).optional(),
});

const roleAssignmentSchema = z.object({
  role: z.enum(['policyholder', 'agent', 'underwriter', 'claims_officer', 'finance_officer', 'admin']),
});

export const usersRouter = Router();
usersRouter.use(authenticate);

usersRouter.get('/', async (req, res) => {
  requireRole(req.auth, 'agent', 'claims_officer', 'finance_officer');
  const query = parse(listQuerySchema, req.query);
  const params: unknown[] = [];
  const clauses: string[] = [];
  if (query.role) {
    params.push(query.role);
    clauses.push(`EXISTS (SELECT 1 FROM user_roles ur2 WHERE ur2.user_id = u.id AND ur2.role_code = $${params.length})`);
  }
  if (query.q) {
    params.push(`%${query.q}%`);
    clauses.push(`(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  const where = clauses.length ? clauses.join(' AND ') : 'TRUE';
  const count = await getPool().query<{ count: string }>(
    `SELECT count(*) AS count FROM users u WHERE ${where}`,
    params,
  );
  params.push(query.pageSize);
  const limitParam = `$${params.length}`;
  params.push((query.page - 1) * query.pageSize);
  const offsetParam = `$${params.length}`;
  const rows = await getPool().query(
    `SELECT u.id, u.email, u.full_name, u.status, u.created_at,
            COALESCE(array_agg(ur.role_code ORDER BY ur.role_code)
              FILTER (WHERE ur.role_code IS NOT NULL), '{}') AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id
      WHERE ${where}
      GROUP BY u.id ORDER BY u.created_at DESC, u.id LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  );
  sendPaginated(
    req,
    res,
    rows.rows.map((row) => ({
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      status: row.status,
      roles: row.roles,
      createdAt: row.created_at,
    })),
    { page: query.page, pageSize: query.pageSize, total: Number(count.rows[0]?.count ?? 0) },
  );
});

usersRouter.get('/:id', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  if (req.auth!.id !== id) requireRole(req.auth, 'agent', 'admin', 'claims_officer', 'finance_officer');
  const user = await loadUserById(id);
  if (!user) throw new AppError('USER_NOT_FOUND', 'User not found');
  sendData(req, res, user);
});

usersRouter.patch('/me', async (req, res) => {
  const body = parse(updateProfileSchema, req.body);
  await withTransaction(async (client) => {
    if (body.fullName) {
      await client.query('UPDATE users SET full_name = $2 WHERE id = $1', [
        req.auth!.id,
        body.fullName,
      ]);
    }
    const profile = await client.query(
      'SELECT user_id FROM customer_profiles WHERE user_id = $1 FOR UPDATE',
      [req.auth!.id],
    );
    if (!profile.rowCount) {
      await client.query('INSERT INTO customer_profiles (user_id) VALUES ($1)', [req.auth!.id]);
    }
    if (body.phone !== undefined || body.dateOfBirth !== undefined) {
      await client.query(
        `UPDATE customer_profiles SET phone = COALESCE($2, phone),
                date_of_birth = COALESCE($3::date, date_of_birth) WHERE user_id = $1`,
        [req.auth!.id, body.phone ?? null, body.dateOfBirth ?? null],
      );
    }
    if (body.nationalId !== undefined) {
      await client.query(
        'UPDATE customer_profiles SET national_id_encrypted = $2 WHERE user_id = $1',
        [req.auth!.id, encryptSensitive(body.nationalId)],
      );
    }
    if (body.bankAccount !== undefined) {
      await client.query(
        'UPDATE customer_profiles SET bank_account_encrypted = $2 WHERE user_id = $1',
        [req.auth!.id, encryptSensitive(body.bankAccount)],
      );
    }
    await appendAudit(client, {
      actorId: req.auth!.id,
      actorRole: req.auth!.roles.join(','),
      action: 'user.profile_updated',
      resourceType: 'user',
      resourceId: req.auth!.id,
      requestId: req.requestId,
      metadata: { fields: Object.keys(body) },
    });
  });
  const user = await loadUserById(req.auth!.id);
  sendData(req, res, user);
});

usersRouter.post('/:id/roles', async (req, res) => {
  requireRole(req.auth, 'admin');
  const id = parse(uuidSchema, req.params.id);
  const body = parse(roleAssignmentSchema, req.body);
  await withTransaction(async (client) => {
    const user = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [id]);
    if (!user.rows[0]) throw new AppError('USER_NOT_FOUND', 'User not found');
    const inserted = await client.query(
      `INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, role_code) DO NOTHING RETURNING role_code`,
      [id, body.role, req.auth!.id],
    );
    await appendAudit(client, {
      actorId: req.auth!.id,
      actorRole: req.auth!.roles.join(','),
      action: 'user.role_granted',
      resourceType: 'user',
      resourceId: id,
      requestId: req.requestId,
      after: { role: body.role, alreadyPresent: inserted.rowCount === 0 },
    });
  });
  const user = await loadUserById(id);
  sendData(req, res, user);
});

usersRouter.delete('/:id/roles/:role', async (req, res) => {
  requireRole(req.auth, 'admin');
  const id = parse(uuidSchema, req.params.id);
  const role = parse(roleAssignmentSchema.shape.role, req.params.role);
  if (id === req.auth!.id) {
    throw new AppError('FORBIDDEN', 'Administrators cannot remove their own roles');
  }
  await withTransaction(async (client) => {
    await client.query('DELETE FROM user_roles WHERE user_id = $1 AND role_code = $2', [id, role]);
    await appendAudit(client, {
      actorId: req.auth!.id,
      actorRole: req.auth!.roles.join(','),
      action: 'user.role_revoked',
      resourceType: 'user',
      resourceId: id,
      requestId: req.requestId,
      before: { role },
    });
  });
  const user = await loadUserById(id);
  if (!user) throw new AppError('USER_NOT_FOUND', 'User not found');
  sendData(req, res, user);
});

usersRouter.post('/:id/password', async (req, res) => {
  requireRole(req.auth, 'admin');
  const id = parse(uuidSchema, req.params.id);
  const body = parse(
    z.object({
      password: z.string().min(12).max(200),
    }),
    req.body,
  );
  const hash = await hashPassword(body.password);
  const result = await getPool().query('UPDATE users SET password_hash = $2 WHERE id = $1', [
    id,
    hash,
  ]);
  if (result.rowCount === 0) throw new AppError('USER_NOT_FOUND', 'User not found');
  await getPool().query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
  sendData(req, res, { passwordReset: true });
});

export { decryptSensitive, maskLast4 };
