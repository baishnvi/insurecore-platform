import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { requireRole } from '../auth/types.js';
import {
  assignClaim,
  createClaim,
  decideAppeal,
  listClaims,
  loadClaimDetail,
  recordDecision,
  runCompleteness,
  submitAppeal,
} from '../domain/claims.js';
import { addClaimDocument, getClaimDocumentForDownload } from '../domain/documents.js';
import { createSettlement, paySettlement } from '../domain/settlements.js';
import { AppError } from '../http/errors.js';
import { requireIdempotencyKey } from '../http/idempotency.js';
import { sendData, sendPaginated } from '../http/respond.js';
import { paginationSchema, parse, uuidSchema } from '../http/validation.js';
import { getQueue } from '../integrations/queue.js';
import { createStorage } from '../integrations/storage.js';
import { createPaymentClient } from '../integrations/payment.js';

const claimSchema = z.object({
  policyId: z.string().uuid(),
  incidentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  claimType: z.string().min(2).max(40),
  claimedAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  description: z.string().min(10).max(4000),
});

const listQuerySchema = paginationSchema.extend({
  status: z.string().max(40).optional(),
  policyId: z.string().uuid().optional(),
  claimantId: z.string().uuid().optional(),
  claimNumber: z.string().max(60).optional(),
  assignedToMe: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

const decisionSchema = z.object({
  decision: z.enum(['approved', 'partially_approved', 'rejected']),
  approvedAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  reasonCodes: z.array(z.string().min(1).max(60)).max(20).default([]),
  notes: z.string().max(4000).optional(),
});

const assignSchema = z.object({ assigneeId: z.string().uuid().optional() });
const appealSchema = z.object({ grounds: z.string().min(10).max(4000) });
const appealDecisionSchema = z.object({
  outcome: z.enum(['upheld', 'overturned']),
  notes: z.string().max(4000).optional(),
});
const settlementSchema = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  notes: z.string().max(2000).optional(),
});
const documentMetaSchema = z.object({
  documentType: z.enum(['identity', 'policy', 'invoice', 'police_report', 'photo', 'medical', 'other']),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

export const claimsRouter = Router();
claimsRouter.use(authenticate);

claimsRouter.post('/', async (req, res) => {
  const body = parse(claimSchema, req.body);
  sendData(req, res, await createClaim(req.auth!, body, req.requestId), 201);
});

claimsRouter.get('/', async (req, res) => {
  const query = parse(listQuerySchema, req.query);
  const result = await listClaims(req.auth!, query, query);
  sendPaginated(req, res, result.items, {
    page: query.page,
    pageSize: query.pageSize,
    total: result.total,
  });
});

claimsRouter.get('/:id', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  const { assertClaimAccess } = await import('../domain/claims.js');
  await assertClaimAccess(req.auth!, id);
  const claim = await loadClaimDetail(id);
  if (!claim) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
  sendData(req, res, claim);
});

claimsRouter.post('/:id/completeness', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  sendData(req, res, await runCompleteness(req.auth!, id, req.requestId));
});

claimsRouter.post('/:id/assign', async (req, res) => {
  requireRole(req.auth, 'claims_officer');
  const id = parse(uuidSchema, req.params.id);
  const body = parse(assignSchema, req.body);
  sendData(req, res, await assignClaim(req.auth!, id, body.assigneeId, req.requestId));
});

claimsRouter.post('/:id/decisions', async (req, res) => {
  requireRole(req.auth, 'claims_officer');
  const id = parse(uuidSchema, req.params.id);
  const body = parse(decisionSchema, req.body);
  sendData(req, res, await recordDecision(req.auth!, id, body, req.requestId));
});

claimsRouter.post('/:id/appeals', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  const body = parse(appealSchema, req.body);
  sendData(req, res, await submitAppeal(req.auth!, id, body, req.requestId), 201);
});

claimsRouter.post('/:id/documents', upload.single('file'), async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  const meta = parse(documentMetaSchema, req.body);
  const claim = await addClaimDocument(
    req.auth!,
    id,
    req.file,
    meta.documentType,
    { storage: createStorage(), queue: getQueue() },
    req,
  );
  sendData(req, res, claim, 201);
});

claimsRouter.post('/:id/settlements', async (req, res) => {
  requireRole(req.auth, 'finance_officer');
  const claimId = parse(uuidSchema, req.params.id);
  const key = requireIdempotencyKey(req);
  const body = parse(settlementSchema, req.body);
  const result = await createSettlement(req.auth!, { claimId, ...body }, key, req.requestId);
  if (result.replay) res.setHeader('X-Idempotent-Replay', 'true');
  sendData(req, res, result, result.replay ? 200 : 201);
});

claimsRouter.post('/:id/settlements/:settlementId/pay', async (req, res) => {
  requireRole(req.auth, 'finance_officer');
  parse(uuidSchema, req.params.id);
  const settlementId = parse(uuidSchema, req.params.settlementId);
  const key = requireIdempotencyKey(req);
  const result = await paySettlement(
    req.auth!,
    settlementId,
    createPaymentClient(),
    key,
    req.requestId,
  );
  if (result.replay) res.setHeader('X-Idempotent-Replay', 'true');
  sendData(req, res, result, result.replay ? 200 : 201);
});

export const appealsRouter = Router();
appealsRouter.use(authenticate);

appealsRouter.post('/:id/decision', async (req, res) => {
  requireRole(req.auth, 'claims_officer', 'admin');
  const id = parse(uuidSchema, req.params.id);
  const body = parse(appealDecisionSchema, req.body);
  sendData(req, res, await decideAppeal(req.auth!, id, body, req.requestId));
});

export const documentsRouter = Router();
documentsRouter.use(authenticate);

documentsRouter.get('/:id', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  const document = await getClaimDocumentForDownload(
    req.auth!,
    id,
    req.requestId ?? 'unknown',
    req.ip,
  );
  res.setHeader('Content-Type', document.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${document.filename.replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(document.data);
});
