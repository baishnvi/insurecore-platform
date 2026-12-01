import { randomUUID } from 'node:crypto';
import { appendAudit } from '../audit/audit.js';
import { getPool, withTransaction, type Queryable } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { money } from '../lib/money.js';
import type { PricingClient } from '../pricing/client.js';
import type { AuthUser } from '../auth/types.js';
import { loadPolicyDetail } from './policies.js';

export interface QuoteInput {
  productId: string;
  customerId?: string;
  effectiveFrom: string;
  effectiveTo: string;
  risk: Record<string, string | number | boolean>;
  coverages: Array<{ code: string; limit?: string; deductible?: string }>;
}

export interface QuoteListFilters {
  status?: string;
  quoteNumber?: string;
  customerId?: string;
  productId?: string;
}

function quoteNumber(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `Q-${date}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function scopeFor(user: AuthUser): { clause: string; params: unknown[] } {
  if (user.roles.includes('admin') || user.roles.includes('underwriter')) {
    return { clause: 'TRUE', params: [] };
  }
  if (user.roles.includes('agent')) {
    return {
      clause: '(q.created_by = $1 OR q.customer_id = $1)',
      params: [user.id],
    };
  }
  if (user.roles.includes('policyholder')) {
    return { clause: 'q.customer_id = $1', params: [user.id] };
  }
  throw new AppError('FORBIDDEN', 'Role cannot access quotes');
}

export async function assertQuoteAccess(
  user: AuthUser,
  quoteId: string,
  row?: { customer_id: string; created_by: string },
): Promise<void> {
  if (user.roles.includes('admin') || user.roles.includes('underwriter')) return;
  const target =
    row ??
    (
      await getPool().query<{ customer_id: string; created_by: string }>(
        'SELECT customer_id, created_by FROM quotes WHERE id = $1',
        [quoteId],
      )
    ).rows[0];
  if (!target) throw new AppError('QUOTE_NOT_FOUND', 'Quote not found');
  if (user.roles.includes('agent') && (target.created_by === user.id || target.customer_id === user.id)) {
    return;
  }
  if (user.roles.includes('policyholder') && target.customer_id === user.id) return;
  throw new AppError('FORBIDDEN', 'You do not have access to this quote');
}

export async function createQuote(
  user: AuthUser,
  input: QuoteInput,
  pricing: PricingClient,
  requestId?: string,
): Promise<Record<string, unknown>> {
  if (!user.roles.some((role) => ['policyholder', 'agent', 'admin'].includes(role))) {
    throw new AppError('FORBIDDEN', 'Role cannot create quotes');
  }

  const customerId = input.customerId ?? user.id;
  if (customerId !== user.id && !user.roles.some((r) => ['agent', 'admin'].includes(r))) {
    throw new AppError('FORBIDDEN', 'You can only request quotes for yourself');
  }

  const customer = await getPool().query<{ id: string }>(
    `SELECT id FROM users WHERE id = $1 AND status = 'active'`,
    [customerId],
  );
  if (!customer.rows[0]) throw new AppError('CUSTOMER_NOT_FOUND', 'Customer not found or inactive');

  const productResult = await getPool().query<{
    product_version_id: string;
    product_code: string;
    product_name: string;
    rule_version_id: string;
    rule_config: Record<string, unknown>;
  }>(
    `SELECT pv.id AS product_version_id, p.code AS product_code, p.name AS product_name,
            rv.id AS rule_version_id, rv.config AS rule_config
       FROM products p
       JOIN product_versions pv
         ON pv.product_id = p.id AND pv.status = 'active'
       JOIN LATERAL (
         SELECT r.id, r.config
           FROM rule_versions r
          WHERE r.product_id = p.id
            AND $2::date BETWEEN r.effective_from AND r.effective_to
          ORDER BY r.version DESC
          LIMIT 1
       ) rv ON TRUE
      WHERE p.id = $1
        AND p.status = 'active'
        AND $2::date BETWEEN pv.effective_from AND pv.effective_to
        AND $3::date BETWEEN pv.effective_from AND pv.effective_to
      ORDER BY pv.version DESC
      LIMIT 1`,
    [input.productId, input.effectiveFrom, input.effectiveTo],
  );
  const product = productResult.rows[0];
  if (!product) {
    throw new AppError('PRODUCT_NOT_FOUND', 'No active product version covers the requested dates');
  }

  const codes = [...new Set(input.coverages.map((coverage) => coverage.code))];
  const coverageResult = await getPool().query<{
    id: string;
    code: string;
    name: string;
    limit_amount: string;
    deductible: string;
    rate: string;
    required: boolean;
  }>(
    `SELECT id, code, name, limit_amount, deductible, rate, required
       FROM coverages WHERE product_version_id = $1 AND code = ANY($2::text[])`,
    [product.product_version_id, codes],
  );
  const byCode = new Map(coverageResult.rows.map((row) => [row.code, row]));
  if (coverageResult.rows.length !== codes.length) {
    throw new AppError('BAD_REQUEST', 'One or more selected coverages are not available');
  }
  const missingRequired = coverageResult.rows.filter(
    (row) => row.required && !codes.includes(row.code),
  );
  if (missingRequired.length > 0) {
    throw new AppError('BAD_REQUEST', 'Required coverages are missing', {
      details: missingRequired.map((row) => ({ path: 'coverages', message: row.code })),
    });
  }

  const selected = input.coverages.map((selection) => {
    const coverage = byCode.get(selection.code)!;
    const limit = selection.limit ?? coverage.limit_amount;
    const deductible = selection.deductible ?? coverage.deductible;
    if (Number(limit) <= 0 || Number(limit) > Number(coverage.limit_amount)) {
      throw new AppError(
        'BAD_REQUEST',
        `Coverage ${coverage.code} limit must be between 0 and ${coverage.limit_amount}`,
      );
    }
    if (Number(deductible) < Number(coverage.deductible) || Number(deductible) >= Number(limit)) {
      throw new AppError(
        'BAD_REQUEST',
        `Coverage ${coverage.code} deductible is outside the allowed range`,
      );
    }
    return { coverage, limit: money(limit), deductible: money(deductible) };
  });

  const pricingResult = await pricing.calculate({
    productCode: product.product_code,
    ruleVersionId: product.rule_version_id,
    ruleConfig: product.rule_config,
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo,
    risk: input.risk,
    coverages: selected.map((item) => ({
      code: item.coverage.code,
      limit: item.limit,
      deductible: item.deductible,
    })),
  });

  const referralThreshold = String(
    (product.rule_config as Record<string, unknown>).underwriting_referral_threshold ?? '999999999.00',
  );
  const status = pricingResult.eligible
    ? Number(pricingResult.premium) >= Number(referralThreshold)
      ? 'referred'
      : 'quoted'
    : 'declined';
  const validityDays = Number(
    (product.rule_config as Record<string, unknown>).quote_validity_days ?? 30,
  );
  const validUntil = new Date(Date.now() + validityDays * 86_400_000);
  const decisionReasons = [...pricingResult.reasons];
  if (status === 'referred' && !decisionReasons.includes('UNDERWRITING_REFERRAL_REQUIRED')) {
    decisionReasons.push('UNDERWRITING_REFERRAL_REQUIRED');
  }

  const id = await withTransaction(async (client) => {
    const quoteId = randomUUID();
    await client.query(
      `INSERT INTO quotes
        (id, quote_number, customer_id, created_by, product_version_id, rule_version_id,
         status, risk_snapshot, effective_from, effective_to, premium_total,
         pricing_breakdown, decision_reasons, valid_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        quoteId,
        quoteNumber(),
        customerId,
        user.id,
        product.product_version_id,
        product.rule_version_id,
        status,
        JSON.stringify(input.risk),
        input.effectiveFrom,
        input.effectiveTo,
        pricingResult.premium,
        JSON.stringify(pricingResult.components),
        decisionReasons,
        validUntil,
      ],
    );

    for (const item of selected) {
      const component = pricingResult.components.find(
        (entry) => entry.code === item.coverage.code,
      );
      await client.query(
        `INSERT INTO quote_coverages
          (quote_id, coverage_id, selected_limit, deductible, premium_share)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          quoteId,
          item.coverage.id,
          item.limit,
          item.deductible,
          component?.amount ?? '0.00',
        ],
      );
    }

    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'quote.created',
      resourceType: 'quote',
      resourceId: quoteId,
      requestId,
      after: {
        status,
        premium: pricingResult.premium,
        product: product.product_code,
        ruleVersionId: product.rule_version_id,
      },
      metadata: { customerId },
    });
    return quoteId;
  });

  return (await loadQuoteDetail(id))!;
}

export async function loadQuoteDetail(id: string, db: Queryable = getPool()) {
  const result = await db.query(
    `SELECT q.*, u.full_name AS customer_name, u.email AS customer_email,
            p.code AS product_code, p.name AS product_name,
            pv.version AS product_version, rv.version AS rule_version
       FROM quotes q
       JOIN users u ON u.id = q.customer_id
       JOIN product_versions pv ON pv.id = q.product_version_id
       JOIN products p ON p.id = pv.product_id
       JOIN rule_versions rv ON rv.id = q.rule_version_id
      WHERE q.id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  const coverages = await db.query(
    `SELECT qc.coverage_id, c.code, c.name, qc.selected_limit, qc.deductible, qc.premium_share
       FROM quote_coverages qc JOIN coverages c ON c.id = qc.coverage_id
      WHERE qc.quote_id = $1 ORDER BY c.code`,
    [id],
  );
  return {
    id: row.id,
    quoteNumber: row.quote_number,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    createdBy: row.created_by,
    productId: row.product_id,
    productCode: row.product_code,
    productName: row.product_name,
    productVersion: row.product_version,
    ruleVersion: row.rule_version,
    ruleVersionId: row.rule_version_id,
    status: row.status,
    risk: row.risk_snapshot,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    premiumTotal: row.premium_total,
    pricingBreakdown: row.pricing_breakdown,
    decisionReasons: row.decision_reasons,
    validUntil: row.valid_until,
    version: row.version,
    createdAt: row.created_at,
    coverages: coverages.rows.map((coverage) => ({
      coverageId: coverage.coverage_id,
      code: coverage.code,
      name: coverage.name,
      limit: coverage.selected_limit,
      deductible: coverage.deductible,
      premiumShare: coverage.premium_share,
    })),
  };
}

export async function listQuotes(
  user: AuthUser,
  filters: QuoteListFilters,
  pagination: { page: number; pageSize: number },
) {
  const scope = scopeFor(user);
  const params: unknown[] = [...scope.params];
  const clauses = [scope.clause];
  const add = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  if (filters.status) clauses.push(`q.status = ${add(filters.status)}`);
  if (filters.quoteNumber) clauses.push(`q.quote_number ILIKE ${add(`%${filters.quoteNumber}%`)}`);
  if (filters.customerId) {
    if (!user.roles.some((r) => ['agent', 'underwriter', 'admin'].includes(r))) {
      throw new AppError('FORBIDDEN', 'Only staff can filter by customer');
    }
    clauses.push(`q.customer_id = ${add(filters.customerId)}`);
  }
  if (filters.productId) clauses.push(`pv.product_id = ${add(filters.productId)}`);

  const where = clauses.join(' AND ');
  const countResult = await getPool().query<{ count: string }>(
    `SELECT count(*) AS count FROM quotes q
       JOIN product_versions pv ON pv.id = q.product_version_id
      WHERE ${where}`,
    params,
  );
  const limit = add(pagination.pageSize);
  const offset = add((pagination.page - 1) * pagination.pageSize);
  const rows = await getPool().query<{ id: string }>(
    `SELECT q.id FROM quotes q
       JOIN product_versions pv ON pv.id = q.product_version_id
      WHERE ${where}
      ORDER BY q.created_at DESC, q.id
      LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const items = await Promise.all(rows.rows.map((row) => loadQuoteDetail(row.id)));
  return { items, total: Number(countResult.rows[0]?.count ?? 0) };
}

export async function getQuote(user: AuthUser, id: string) {
  const row = await getPool().query<{ customer_id: string; created_by: string }>(
    'SELECT customer_id, created_by FROM quotes WHERE id = $1',
    [id],
  );
  if (!row.rows[0]) throw new AppError('QUOTE_NOT_FOUND', 'Quote not found');
  await assertQuoteAccess(user, id, row.rows[0]);
  return (await loadQuoteDetail(id))!;
}

export async function acceptQuote(
  user: AuthUser,
  quoteId: string,
  requestId?: string,
): Promise<{ policy: Record<string, unknown>; replay: boolean }> {
  const result = await withTransaction(async (client) => {
    const quoteResult = await client.query<{
      id: string;
      customer_id: string;
      created_by: string;
      product_version_id: string;
      rule_version_id: string;
      status: string;
      risk_snapshot: Record<string, unknown>;
      effective_from: string;
      effective_to: string;
      premium_total: string | null;
      pricing_breakdown: Array<{ code: string; label?: string; amount: string; basis?: unknown }>;
      valid_until: Date;
    }>('SELECT * FROM quotes WHERE id = $1 FOR UPDATE', [quoteId]);
    const quote = quoteResult.rows[0];
    if (!quote) throw new AppError('QUOTE_NOT_FOUND', 'Quote not found');

    if (
      user.id !== quote.customer_id &&
      user.id !== quote.created_by &&
      !user.roles.some((r) => ['agent', 'admin'].includes(r))
    ) {
      throw new AppError('FORBIDDEN', 'You do not have access to this quote');
    }

    if (quote.status === 'accepted') {
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM policies WHERE quote_id = $1',
        [quoteId],
      );
      if (existing.rows[0]) {
        return { policyId: existing.rows[0].id, replay: true };
      }
      throw new AppError('QUOTE_NOT_ACCEPTABLE', 'Quote is already accepted');
    }
    if (quote.status !== 'quoted') {
      throw new AppError(
        'QUOTE_NOT_ACCEPTABLE',
        quote.status === 'referred'
          ? 'Quote is awaiting underwriting review'
          : 'Quote cannot be accepted in its current state',
      );
    }
    if (new Date(quote.valid_until).getTime() <= Date.now()) {
      throw new AppError('QUOTE_EXPIRED', 'Quote has expired; request a new quote');
    }
    if (quote.effective_to < new Date().toISOString().slice(0, 10)) {
      throw new AppError('QUOTE_EXPIRED', 'Quote coverage period is in the past');
    }
    if (!quote.premium_total) {
      throw new AppError('QUOTE_NOT_ACCEPTABLE', 'Quote has no premium');
    }

    const policyId = randomUUID();
    const policyNumber = `P-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 8).toUpperCase()}`;
    await client.query(
      `INSERT INTO policies
        (id, policy_number, quote_id, customer_id, product_version_id, rule_version_id,
         risk_snapshot, status, effective_from, effective_to, premium_total, current_version,
         created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,1,$11)`,
      [
        policyId,
        policyNumber,
        quote.id,
        quote.customer_id,
        quote.product_version_id,
        quote.rule_version_id,
        JSON.stringify(quote.risk_snapshot),
        quote.effective_from,
        quote.effective_to,
        quote.premium_total,
        user.id,
      ],
    );

    const coverages = await client.query(
      `SELECT c.code, c.name, qc.selected_limit, qc.deductible, qc.premium_share
         FROM quote_coverages qc JOIN coverages c ON c.id = qc.coverage_id
        WHERE qc.quote_id = $1`,
      [quote.id],
    );
    const policyVersionId = randomUUID();
    await client.query(
      `INSERT INTO policy_versions
        (id, policy_id, version, premium_total, coverage_snapshot, effective_from, effective_to, created_by)
       VALUES ($1,$2,1,$3,$4,$5,$6,$7)`,
      [
        policyVersionId,
        policyId,
        quote.premium_total,
        JSON.stringify(
          coverages.rows.map((coverage) => ({
            code: coverage.code,
            name: coverage.name,
            limit: coverage.selected_limit,
            deductible: coverage.deductible,
          })),
        ),
        quote.effective_from,
        quote.effective_to,
        user.id,
      ],
    );

    for (const component of quote.pricing_breakdown) {
      await client.query(
        `INSERT INTO premium_components (policy_version_id, code, amount, calc_basis)
         VALUES ($1,$2,$3,$4)`,
        [
          policyVersionId,
          component.code,
          component.amount,
          JSON.stringify(component.basis ?? { label: component.label ?? '' }),
        ],
      );
    }

    const customer = await client.query<{ full_name: string; date_of_birth: string | null }>(
      `SELECT u.full_name, p.date_of_birth::text AS date_of_birth
         FROM users u LEFT JOIN customer_profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [quote.customer_id],
    );
    await client.query(
      `INSERT INTO insured_parties (policy_id, full_name, date_of_birth, relationship)
       VALUES ($1,$2,$3,'self')`,
      [policyId, customer.rows[0]?.full_name ?? 'Policyholder', customer.rows[0]?.date_of_birth ?? null],
    );

    await client.query(`UPDATE quotes SET status = 'accepted', version = version + 1 WHERE id = $1`, [
      quote.id,
    ]);
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'policy.issued',
      resourceType: 'policy',
      resourceId: policyId,
      requestId,
      after: { policyNumber, premium: quote.premium_total, quoteId: quote.id },
    });
    return { policyId, replay: false };
  });

  const policy = await loadPolicyDetail(result.policyId);
  if (!policy) throw new AppError('POLICY_NOT_FOUND', 'Issued policy could not be loaded');
  return { policy, replay: result.replay };
}

export async function recordUnderwritingDecision(
  user: AuthUser,
  quoteId: string,
  input: { decision: 'approve' | 'decline' | 'refer'; reasonCodes: string[]; notes?: string },
  requestId?: string,
) {
  return withTransaction(async (client) => {
    const result = await client.query<{ status: string }>(
      'SELECT status FROM quotes WHERE id = $1 FOR UPDATE',
      [quoteId],
    );
    const quote = result.rows[0];
    if (!quote) throw new AppError('QUOTE_NOT_FOUND', 'Quote not found');
    if (!['referred', 'quoted'].includes(quote.status)) {
      throw new AppError('UNDERWRITING_NOT_ALLOWED', 'Quote is not awaiting underwriting review');
    }
    const nextStatus =
      input.decision === 'approve' ? 'quoted' : input.decision === 'decline' ? 'declined' : 'referred';
    await client.query(
      `UPDATE quotes SET status = $2, version = version + 1, updated_at = now() WHERE id = $1`,
      [quoteId, nextStatus],
    );
    await client.query(
      `INSERT INTO quote_decisions (quote_id, decision, reason_codes, notes, decided_by)
       VALUES ($1,$2,$3,$4,$5)`,
      [quoteId, input.decision, input.reasonCodes, input.notes ?? null, user.id],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'quote.underwriting_decision',
      resourceType: 'quote',
      resourceId: quoteId,
      requestId,
      before: { status: quote.status },
      after: { status: nextStatus, decision: input.decision, reasonCodes: input.reasonCodes },
    });
    return loadQuoteDetail(quoteId, client);
  });
}
