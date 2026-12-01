import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { requireRole } from '../auth/types.js';
import { listSettlements } from '../domain/settlements.js';
import { getPool } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { sendData, sendPaginated } from '../http/respond.js';
import { paginationSchema, parse, uuidSchema } from '../http/validation.js';

const listQuerySchema = paginationSchema.extend({ status: z.string().max(30).optional() });

export const settlementsRouter = Router();
settlementsRouter.use(authenticate);

settlementsRouter.get('/', async (req, res) => {
  requireRole(req.auth, 'finance_officer', 'claims_officer');
  const query = parse(listQuerySchema, req.query);
  const result = await listSettlements(req.auth!, query, query.status);
  sendPaginated(req, res, result.items, {
    page: query.page,
    pageSize: query.pageSize,
    total: result.total,
  });
});

settlementsRouter.get('/:id', async (req, res) => {
  requireRole(req.auth, 'finance_officer', 'claims_officer');
  const id = parse(uuidSchema, req.params.id);
  const result = await getPool().query(
    `SELECT s.*, p.status AS payment_status, p.provider, p.provider_ref, p.failure_code
       FROM settlements s LEFT JOIN payments p ON p.settlement_id = s.id
      WHERE s.id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Settlement not found');
  sendData(req, res, {
    id: row.id,
    claimId: row.claim_id,
    decisionId: row.decision_id,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    payment: row.payment_status
      ? {
          status: row.payment_status,
          provider: row.provider,
          providerRef: row.provider_ref,
          failureCode: row.failure_code,
        }
      : null,
  });
});
