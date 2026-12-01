import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { requireRole } from '../auth/types.js';
import { getPool } from '../db/pool.js';
import { sendPaginated } from '../http/respond.js';
import { paginationSchema, parse } from '../http/validation.js';
import { sha256, stableStringify } from '../lib/crypto.js';

const querySchema = paginationSchema.extend({
  action: z.string().max(80).optional(),
  resourceType: z.string().max(60).optional(),
  actorId: z.string().uuid().optional(),
});

export const auditRouter = Router();
auditRouter.use(authenticate);

auditRouter.get('/', async (req, res) => {
  requireRole(req.auth, 'admin');
  const query = parse(querySchema, req.query);
  const params: unknown[] = [];
  const clauses: string[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (query.action) clauses.push(`action = ${add(query.action)}`);
  if (query.resourceType) clauses.push(`resource_type = ${add(query.resourceType)}`);
  if (query.actorId) clauses.push(`actor_id = ${add(query.actorId)}`);
  const where = clauses.length ? clauses.join(' AND ') : 'TRUE';
  const count = await getPool().query<{ count: string }>(
    `SELECT count(*) AS count FROM audit_events WHERE ${where}`,
    params,
  );
  const limit = add(query.pageSize);
  const offset = add((query.page - 1) * query.pageSize);
  const rows = await getPool().query(
    `SELECT id, occurred_at, actor_id, actor_role, action, resource_type, resource_id,
            request_id, before_hash, after_hash, metadata, prev_hash, event_hash
       FROM audit_events WHERE ${where}
      ORDER BY occurred_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  sendPaginated(
    req,
    res,
    rows.rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurred_at,
      actorId: row.actor_id,
      actorRole: row.actor_role,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      requestId: row.request_id,
      beforeHash: row.before_hash,
      afterHash: row.after_hash,
      metadata: row.metadata,
      prevHash: row.prev_hash,
      eventHash: row.event_hash,
    })),
    { page: query.page, pageSize: query.pageSize, total: Number(count.rows[0]?.count ?? 0) },
  );
});

auditRouter.get('/verify', async (req, res) => {
  requireRole(req.auth, 'admin');
  const rows = await getPool().query<{
    occurred_at: Date;
    actor_id: string | null;
    actor_role: string | null;
    action: string;
    resource_type: string;
    resource_id: string | null;
    request_id: string | null;
    before_hash: string | null;
    after_hash: string | null;
    metadata: Record<string, unknown>;
    prev_hash: string;
    event_hash: string;
  }>(`SELECT * FROM audit_events ORDER BY occurred_at ASC, id ASC`);

  let previous = 'GENESIS';
  let valid = true;
  let brokenAt: string | null = null;
  for (const row of rows.rows) {
    const payload = {
      actorId: row.actor_id,
      actorRole: row.actor_role,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      requestId: row.request_id,
      occurredAt: row.occurred_at.toISOString(),
      beforeHash: row.before_hash,
      afterHash: row.after_hash,
      metadata: row.metadata,
    };
    const expected = sha256(`${previous}|${stableStringify(payload)}`);
    if (expected !== row.event_hash || row.prev_hash !== previous) {
      valid = false;
      brokenAt = row.event_hash;
      break;
    }
    previous = row.event_hash;
  }
  res.status(200).json({
    data: { valid, checked: rows.rows.length, brokenAt },
    meta: { requestId: req.requestId },
  });
});
