import { randomUUID } from 'node:crypto';
import { appendAudit } from '../audit/audit.js';
import type { AuthUser } from '../auth/types.js';
import { getPool, withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { sha256, stableStringify } from '../lib/crypto.js';
import { money } from '../lib/money.js';

export interface CoverageInput {
  code: string;
  name: string;
  limitAmount: string;
  deductible?: string;
  rate: string;
  exclusions?: string[];
  required?: boolean;
}

export interface ProductInput {
  code: string;
  name: string;
  description?: string;
  effectiveFrom: string;
  effectiveTo: string;
  ruleConfig: Record<string, unknown>;
  coverages: CoverageInput[];
}

function validateCoverages(coverages: CoverageInput[]): void {
  const seen = new Set<string>();
  for (const coverage of coverages) {
    if (seen.has(coverage.code)) {
      throw new AppError('BAD_REQUEST', `Duplicate coverage code ${coverage.code}`);
    }
    seen.add(coverage.code);
    if (!/^[a-z][a-z0-9_]{2,40}$/.test(coverage.code)) {
      throw new AppError('BAD_REQUEST', `Invalid coverage code ${coverage.code}`);
    }
    if (!/^\d+(\.\d{1,2})?$/.test(coverage.limitAmount) || Number(coverage.limitAmount) <= 0) {
      throw new AppError('BAD_REQUEST', `Coverage ${coverage.code} limit must be positive`);
    }
    if (coverage.deductible && Number(coverage.deductible) >= Number(coverage.limitAmount)) {
      throw new AppError('BAD_REQUEST', `Coverage ${coverage.code} deductible must be below limit`);
    }
    if (!/^\d+(\.\d{1,6})?$/.test(coverage.rate)) {
      throw new AppError('BAD_REQUEST', `Coverage ${coverage.code} rate is invalid`);
    }
  }
  if (coverages.length === 0) {
    throw new AppError('BAD_REQUEST', 'At least one coverage is required');
  }
  if (!coverages.some((coverage) => coverage.required)) {
    coverages[0]!.required = true;
  }
}

export async function createProduct(
  user: AuthUser,
  input: ProductInput,
  requestId?: string,
): Promise<Record<string, unknown>> {
  if (!user.roles.some((role) => ['admin', 'underwriter'].includes(role))) {
    throw new AppError('FORBIDDEN', 'Only underwriters and admins can manage products');
  }
  if (!/^[A-Z][A-Z0-9_]{2,30}$/.test(input.code)) {
    throw new AppError('BAD_REQUEST', 'Product code must be uppercase alphanumeric/underscore');
  }
  if (input.effectiveTo <= input.effectiveFrom) {
    throw new AppError('BAD_REQUEST', 'effectiveTo must be after effectiveFrom');
  }
  validateCoverages(input.coverages);

  const productId = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO products (id, code, name, description)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [randomUUID(), input.code, input.name, input.description ?? ''],
    );
    const id = inserted.rows[0]!.id;
    const versionId = randomUUID();
    await client.query(
      `INSERT INTO product_versions (id, product_id, version, effective_from, effective_to)
       VALUES ($1,$2,1,$3,$4)`,
      [versionId, id, input.effectiveFrom, input.effectiveTo],
    );
    for (const coverage of input.coverages) {
      await client.query(
        `INSERT INTO coverages
          (product_version_id, code, name, limit_amount, deductible, rate, exclusions, required)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          versionId,
          coverage.code,
          coverage.name,
          money(coverage.limitAmount),
          money(coverage.deductible ?? '0'),
          coverage.rate,
          JSON.stringify(coverage.exclusions ?? []),
          coverage.required ?? false,
        ],
      );
    }
    const config = JSON.stringify(input.ruleConfig);
    await client.query(
      `INSERT INTO rule_versions
        (product_id, version, config, checksum, effective_from, effective_to)
       VALUES ($1,1,$2,$3,$4,$5)`,
      [
        id,
        config,
        sha256(stableStringify(input.ruleConfig)),
        input.effectiveFrom,
        input.effectiveTo,
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'product.created',
      resourceType: 'product',
      resourceId: id,
      requestId,
      after: { code: input.code, version: 1, coverages: input.coverages.length },
    });
    return id;
  });

  return (await getProduct(productId))!;
}

export async function addProductVersion(
  user: AuthUser,
  productId: string,
  input: {
    effectiveFrom: string;
    effectiveTo: string;
    ruleConfig: Record<string, unknown>;
    coverages: CoverageInput[];
  },
  requestId?: string,
): Promise<Record<string, unknown>> {
  if (!user.roles.some((role) => ['admin', 'underwriter'].includes(role))) {
    throw new AppError('FORBIDDEN', 'Only underwriters and admins can manage products');
  }
  if (input.effectiveTo <= input.effectiveFrom) {
    throw new AppError('BAD_REQUEST', 'effectiveTo must be after effectiveFrom');
  }
  validateCoverages(input.coverages);

  await withTransaction(async (client) => {
    const product = await client.query('SELECT id FROM products WHERE id = $1 FOR UPDATE', [
      productId,
    ]);
    if (!product.rows[0]) throw new AppError('PRODUCT_NOT_FOUND', 'Product not found');

    const overlap = await client.query(
      `SELECT 1 FROM product_versions
        WHERE product_id = $1 AND daterange(effective_from, effective_to, '[]')
              && daterange($2::date, $3::date, '[]')`,
      [productId, input.effectiveFrom, input.effectiveTo],
    );
    if (overlap.rowCount) {
      throw new AppError(
        'CONFLICT',
        'Product version effective dates overlap an existing version',
      );
    }
    const next = await client.query<{ next: number }>(
      'SELECT COALESCE(MAX(version), 0) + 1 AS next FROM product_versions WHERE product_id = $1',
      [productId],
    );
    const nextVersion = next.rows[0]!.next;
    const versionId = randomUUID();
    await client.query(
      `INSERT INTO product_versions (id, product_id, version, effective_from, effective_to)
       VALUES ($1,$2,$3,$4,$5)`,
      [versionId, productId, nextVersion, input.effectiveFrom, input.effectiveTo],
    );
    for (const coverage of input.coverages) {
      await client.query(
        `INSERT INTO coverages
          (product_version_id, code, name, limit_amount, deductible, rate, exclusions, required)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          versionId,
          coverage.code,
          coverage.name,
          money(coverage.limitAmount),
          money(coverage.deductible ?? '0'),
          coverage.rate,
          JSON.stringify(coverage.exclusions ?? []),
          coverage.required ?? false,
        ],
      );
    }
    const nextRule = await client.query<{ next: number }>(
      'SELECT COALESCE(MAX(version), 0) + 1 AS next FROM rule_versions WHERE product_id = $1',
      [productId],
    );
    await client.query(
      `INSERT INTO rule_versions
        (product_id, version, config, checksum, effective_from, effective_to)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        productId,
        nextRule.rows[0]!.next,
        JSON.stringify(input.ruleConfig),
        sha256(stableStringify(input.ruleConfig)),
        input.effectiveFrom,
        input.effectiveTo,
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'product.version_created',
      resourceType: 'product',
      resourceId: productId,
      requestId,
      after: { version: nextVersion, effectiveFrom: input.effectiveFrom },
    });
  });

  return (await getProduct(productId))!;
}

export async function listProducts() {
  const result = await getPool().query(
    `SELECT p.id, p.code, p.name, p.description, p.status, p.created_at,
            (SELECT count(*) FROM product_versions pv WHERE pv.product_id = p.id)::int AS version_count
       FROM products p ORDER BY p.name`,
  );
  return result.rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    status: row.status,
    versionCount: row.version_count,
    createdAt: row.created_at,
  }));
}

export async function getProduct(id: string) {
  const result = await getPool().query('SELECT * FROM products WHERE id = $1', [id]);
  const product = result.rows[0];
  if (!product) return null;
  const versions = await getPool().query(
    `SELECT * FROM product_versions WHERE product_id = $1 ORDER BY version DESC`,
    [id],
  );
  const rules = await getPool().query(
    `SELECT id, version, config, checksum, effective_from::text AS effective_from,
            effective_to::text AS effective_to, created_at
       FROM rule_versions WHERE product_id = $1 ORDER BY version DESC`,
    [id],
  );
  const versionIds = versions.rows.map((row) => row.id);
  const coverages = versionIds.length
    ? await getPool().query(
        `SELECT * FROM coverages WHERE product_version_id = ANY($1::uuid[]) ORDER BY code`,
        [versionIds],
      )
    : { rows: [] };

  return {
    id: product.id,
    code: product.code,
    name: product.name,
    description: product.description,
    status: product.status,
    createdAt: product.created_at,
    versions: versions.rows.map((version) => ({
      id: version.id,
      version: version.version,
      status: version.status,
      effectiveFrom: version.effective_from,
      effectiveTo: version.effective_to,
      coverages: coverages.rows
        .filter((coverage) => coverage.product_version_id === version.id)
        .map((coverage) => ({
          id: coverage.id,
          code: coverage.code,
          name: coverage.name,
          limitAmount: coverage.limit_amount,
          deductible: coverage.deductible,
          rate: coverage.rate,
          exclusions: coverage.exclusions,
          required: coverage.required,
        })),
    })),
    rules: rules.rows.map((rule) => ({
      id: rule.id,
      version: rule.version,
      config: rule.config,
      checksum: rule.checksum,
      effectiveFrom: rule.effective_from,
      effectiveTo: rule.effective_to,
    })),
  };
}
