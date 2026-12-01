import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware.js';
import { addProductVersion, createProduct, getProduct, listProducts } from '../domain/products.js';
import { AppError } from '../http/errors.js';
import { sendData } from '../http/respond.js';
import { parse, uuidSchema } from '../http/validation.js';

const coverageSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  limitAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  deductible: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  rate: z.string().regex(/^\d+(\.\d{1,6})?$/),
  exclusions: z.array(z.string().max(40)).max(20).optional(),
  required: z.boolean().optional(),
});

const productSchema = z.object({
  code: z.string().min(3).max(30),
  name: z.string().min(3).max(120),
  description: z.string().max(2000).optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ruleConfig: z.record(z.string(), z.unknown()),
  coverages: z.array(coverageSchema).min(1).max(30),
});

const versionSchema = z.object({
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ruleConfig: z.record(z.string(), z.unknown()),
  coverages: z.array(coverageSchema).min(1).max(30),
});

export const productsRouter = Router();

productsRouter.use(authenticate);

productsRouter.get('/', async (req, res) => {
  sendData(req, res, await listProducts());
});

productsRouter.get('/:id', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  const product = await getProduct(id);
  if (!product) throw new AppError('PRODUCT_NOT_FOUND', 'Product not found');
  sendData(req, res, product);
});

productsRouter.post('/', async (req, res) => {
  const body = parse(productSchema, req.body);
  const product = await createProduct(req.auth!, body, req.requestId);
  sendData(req, res, product, 201);
});

productsRouter.post('/:id/versions', async (req, res) => {
  const id = parse(uuidSchema, req.params.id);
  const body = parse(versionSchema, req.body);
  const product = await addProductVersion(req.auth!, id, body, req.requestId);
  sendData(req, res, product, 201);
});
