import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { requireRole } from '../auth/types.js';
import { createPricingClient } from '../pricing/client.js';
import {
  acceptQuote,
  createQuote,
  getQuote,
  listQuotes,
  recordUnderwritingDecision,
} from '../domain/quotes.js';
import { AppError } from '../http/errors.js';
import { sendData, sendPaginated } from '../http/respond.js';
import { offsetOf, paginationSchema, parse, uuidSchema } from '../http/validation.js';

const quoteSchema = z.object({
  productId: z.string().uuid(),
  customerId: z.string().uuid().optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  risk: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  coverages: z
    .array(
      z.object({
        code: z.string().min(2).max(40),
        limit: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        deductible: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
      }),
    )
    .min(1)
    .max(20),
});

const decisionSchema = z.object({
  decision: z.enum(['approve', 'decline', 'refer']),
  reasonCodes: z.array(z.string().min(1).max(60)).max(20).default([]),
  notes: z.string().max(2000).optional(),
});

const listQuerySchema = paginationSchema.extend({
  status: z.string().max(40).optional(),
  quoteNumber: z.string().max(60).optional(),
  customerId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
});

export const quotesRouter = Router();
quotesRouter.use(authenticate);

quotesRouter.post('/', async (req, res) => {
  const body = parse(quoteSchema, req.body);
  if (body.effectiveTo <= body.effectiveFrom) {
    throw new AppError('BAD_REQUEST', 'effectiveTo must be after effectiveFrom');
  }
  if (body.effectiveTo < new Date().toISOString().slice(0, 10)) {
    throw new AppError('BAD_REQUEST', 'Coverage period cannot be entirely in the past');
  }
  const quote = await createQuote(req.auth!, body, createPricingClient(), req.requestId);
  sendData(req, res, quote, 201);
});

quotesRouter.get('/', async (req, res) => {
  const query = parse(listQuerySchema, req.query);
  const result = await listQuotes(req.auth!, query, query);
  sendPaginated(req, res, result.items, {
    page: query.page,
    pageSize: query.pageSize,
    total: result.total,
  });
});

quotesRouter.get('/:id', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  sendData(req, res, await getQuote(req.auth!, id));
});

quotesRouter.post('/:id/accept', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  const result = await acceptQuote(req.auth!, id, req.requestId);
  if (result.replay) res.setHeader('X-Idempotent-Replay', 'true');
  sendData(req, res, result.policy, result.replay ? 200 : 201);
});

quotesRouter.post('/:id/underwriting', async (req, res) => {
  requireRole(req.auth, 'underwriter');
  const id = parse(uuidSchema, req.params.id);
  const body = parse(decisionSchema, req.body);
  sendData(req, res, await recordUnderwritingDecision(req.auth!, id, body, req.requestId));
});

export { offsetOf };
