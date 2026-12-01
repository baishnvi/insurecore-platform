import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { applyEndorsement, getPolicy, listPolicies, renewPolicy } from '../domain/policies.js';
import { AppError } from '../http/errors.js';
import { requireIdempotencyKey } from '../http/idempotency.js';
import { sendData, sendPaginated } from '../http/respond.js';
import { paginationSchema, parse, uuidSchema } from '../http/validation.js';
import { createPricingClient } from '../pricing/client.js';

const listQuerySchema = paginationSchema.extend({
  status: z.string().max(30).optional(),
  customerId: z.string().uuid().optional(),
  policyNumber: z.string().max(60).optional(),
});

const endorsementSchema = z.object({
  type: z.enum(['coverage_change', 'party_change', 'address_change']),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  details: z.record(z.string(), z.unknown()),
});

const renewalSchema = z.object({
  renewalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const policiesRouter = Router();
policiesRouter.use(authenticate);

policiesRouter.get('/', async (req, res) => {
  const query = parse(listQuerySchema, req.query);
  const result = await listPolicies(req.auth!, query, query);
  sendPaginated(req, res, result.items, {
    page: query.page,
    pageSize: query.pageSize,
    total: result.total,
  });
});

policiesRouter.get('/:id', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  sendData(req, res, await getPolicy(req.auth!, id));
});

policiesRouter.post('/:id/endorsements', async (req, res) => {
  const policyId = parse(uuidSchema, req.params.id);
  const key = requireIdempotencyKey(req);
  const body = parse(endorsementSchema, req.body);
  const effectiveDate = body.effectiveDate;
  if (body.type === 'coverage_change' && !body.details.coverageCode) {
    throw new AppError('BAD_REQUEST', 'coverageCode is required for a coverage change');
  }
  const result = await applyEndorsement(
    req.auth!,
    policyId,
    { ...body, effectiveDate },
    createPricingClient(),
    key,
    req.requestId,
  );
  if (result.replay) res.setHeader('X-Idempotent-Replay', 'true');
  sendData(req, res, result, result.replay ? 200 : 201);
});

policiesRouter.post('/:id/renewals', async (req, res) => {
  const policyId = parse(uuidSchema, req.params.id);
  const key = requireIdempotencyKey(req);
  const body = parse(renewalSchema, req.body);
  const result = await renewPolicy(
    req.auth!,
    policyId,
    body.renewalDate,
    createPricingClient(),
    key,
    req.requestId,
  );
  if (result.replay) res.setHeader('X-Idempotent-Replay', 'true');
  sendData(req, res, result, result.replay ? 200 : 201);
});
