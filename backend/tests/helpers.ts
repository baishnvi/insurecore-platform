import request from 'supertest';
import { createApp } from '../src/app.js';
import { DEMO_PASSWORD, seedDatabase } from '../src/db/seed.js';
import { getPool } from '../src/db/pool.js';

export const app = createApp();
export const BASE = '/api/v1';

export interface Session {
  token: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    roles: string[];
  };
  cookie: string;
}

export async function resetDatabase(): Promise<void> {
  await seedDatabase();
}

export async function login(email: string, password = DEMO_PASSWORD): Promise<Session> {
  const response = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  if (response.status !== 200) {
    throw new Error(`login failed for ${email}: ${response.status} ${JSON.stringify(response.body)}`);
  }
  const setCookie = (response.headers['set-cookie'] ?? []) as unknown as string[];
  return {
    token: response.body.data.accessToken as string,
    user: response.body.data.user as Session['user'],
    cookie: (setCookie[0] ?? '').split(';')[0] ?? '',
  };
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export async function userId(email: string): Promise<string> {
  const result = await getPool().query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
    email,
  ]);
  const row = result.rows[0];
  if (!row) throw new Error(`missing user ${email}`);
  return row.id;
}

export async function productByCode(code: string): Promise<{
  productId: string;
  versionId: string;
  version: number;
  coverages: Array<{ id: string; code: string; limitAmount: string; deductible: string }>;
}> {
  const result = await getPool().query<{
    product_id: string;
    version_id: string;
    version: number;
  }>(
    `SELECT prod.id AS product_id, pv.id AS version_id, pv.version
       FROM products prod
       JOIN product_versions pv ON pv.product_id = prod.id
      WHERE prod.code = $1
      ORDER BY pv.version DESC LIMIT 1`,
    [code],
  );
  const row = result.rows[0];
  if (!row) throw new Error(`missing product ${code}`);
  const coverages = await getPool().query<{
    id: string;
    code: string;
    limit_amount: string;
    deductible: string;
  }>(
    `SELECT id, code, limit_amount, deductible FROM coverages
      WHERE product_version_id = $1 ORDER BY code`,
    [row.version_id],
  );
  return {
    productId: row.product_id,
    versionId: row.version_id,
    version: row.version,
    coverages: coverages.rows.map((coverage) => ({
      id: coverage.id,
      code: coverage.code,
      limitAmount: coverage.limit_amount,
      deductible: coverage.deductible,
    })),
  };
}

export async function policyByNumber(policyNumber: string): Promise<{ id: string; status: string }> {
  const result = await getPool().query<{ id: string; status: string }>(
    'SELECT id, status FROM policies WHERE policy_number = $1',
    [policyNumber],
  );
  const row = result.rows[0];
  if (!row) throw new Error(`missing policy ${policyNumber}`);
  return row;
}

export async function claimByNumber(claimNumber: string): Promise<{
  id: string;
  status: string;
  approvedAmount: string | null;
  claimantId: string;
}> {
  const result = await getPool().query<{
    id: string;
    status: string;
    approved_amount: string | null;
    claimant_id: string;
  }>('SELECT id, status, approved_amount, claimant_id FROM claims WHERE claim_number = $1', [
    claimNumber,
  ]);
  const row = result.rows[0];
  if (!row) throw new Error(`missing claim ${claimNumber}`);
  return {
    id: row.id,
    status: row.status,
    approvedAmount: row.approved_amount,
    claimantId: row.claimant_id,
  };
}

export function isoDay(offset: number): string {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export async function countRows(sql: string, params: unknown[] = []): Promise<number> {
  const result = await getPool().query<{ count: string }>(sql, params);
  return Number(result.rows[0]?.count ?? 0);
}
