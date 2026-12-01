import { randomUUID } from 'node:crypto';
import { appendAudit } from '../audit/audit.js';
import type { AuthUser } from '../auth/types.js';
import { getPool, withTransaction, type Queryable } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { Decimal, money } from '../lib/money.js';
import type { PricingClient } from '../pricing/client.js';

export interface PolicyRowScope {
  customer_id: string;
  quote_created_by: string;
}

function addDays(dateString: string, days: number): string {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function policyNumber(): string {
  return `P-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

export async function assertPolicyAccess(
  user: AuthUser,
  policyId: string,
  row?: PolicyRowScope,
): Promise<void> {
  if (
    user.roles.some((role) =>
      ['admin', 'underwriter', 'claims_officer', 'finance_officer'].includes(role),
    )
  ) {
    return;
  }
  const target =
    row ??
    (
      await getPool().query<PolicyRowScope>(
        `SELECT p.customer_id, q.created_by AS quote_created_by
           FROM policies p JOIN quotes q ON q.id = p.quote_id WHERE p.id = $1`,
        [policyId],
      )
    ).rows[0];
  if (!target) throw new AppError('POLICY_NOT_FOUND', 'Policy not found');
  if (target.customer_id === user.id) return;
  if (user.roles.includes('agent') && target.quote_created_by === user.id) return;
  throw new AppError('FORBIDDEN', 'You do not have access to this policy');
}

export async function loadPolicyDetail(id: string, db: Queryable = getPool()) {
  const result = await db.query(
    `SELECT p.*, u.full_name AS customer_name, u.email AS customer_email,
            prod.code AS product_code, prod.name AS product_name,
            pv.version AS product_version, rv.version AS rule_version,
            q.created_by AS quote_created_by
       FROM policies p
       JOIN users u ON u.id = p.customer_id
       JOIN product_versions pv ON pv.id = p.product_version_id
       JOIN products prod ON prod.id = pv.product_id
       JOIN rule_versions rv ON rv.id = p.rule_version_id
       JOIN quotes q ON q.id = p.quote_id
      WHERE p.id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;

  const versions = await db.query(
    `SELECT id, version, premium_total, coverage_snapshot, effective_from, effective_to, created_at
       FROM policy_versions WHERE policy_id = $1 ORDER BY version`,
    [id],
  );
  const latestVersionId = versions.rows[versions.rows.length - 1]?.id;
  const components = latestVersionId
    ? await db.query(
        `SELECT code, amount, calc_basis FROM premium_components
          WHERE policy_version_id = $1 ORDER BY code`,
        [latestVersionId],
      )
    : { rows: [] };
  const parties = await db.query(
    `SELECT id, full_name, date_of_birth::text AS date_of_birth, relationship
       FROM insured_parties WHERE policy_id = $1 ORDER BY created_at`,
    [id],
  );
  const endorsements = await db.query(
    `SELECT id, type, effective_date::text, status, delta_premium, details, created_at
       FROM endorsements WHERE policy_id = $1 ORDER BY created_at DESC`,
    [id],
  );
  const renewals = await db.query(
    `SELECT id, renewal_date::text, quoted_premium, status, new_policy_id, created_at
       FROM renewals WHERE policy_id = $1 ORDER BY created_at DESC`,
    [id],
  );

  return {
    id: row.id,
    policyNumber: row.policy_number,
    quoteId: row.quote_id,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    productCode: row.product_code,
    productName: row.product_name,
    productVersion: row.product_version,
    ruleVersion: row.rule_version,
    status: row.status,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    premiumTotal: row.premium_total,
    currency: row.currency,
    currentVersion: row.current_version,
    version: row.version,
    risk: row.risk_snapshot,
    createdAt: row.created_at,
    quoteCreatedBy: row.quote_created_by,
    versions: versions.rows.map((version) => ({
      id: version.id,
      version: version.version,
      premiumTotal: version.premium_total,
      coverage: version.coverage_snapshot,
      effectiveFrom: version.effective_from,
      effectiveTo: version.effective_to,
      createdAt: version.created_at,
    })),
    premiumComponents: components.rows.map((component) => ({
      code: component.code,
      amount: component.amount,
      basis: component.calc_basis,
    })),
    insuredParties: parties.rows.map((party) => ({
      id: party.id,
      fullName: party.full_name,
      dateOfBirth: party.date_of_birth,
      relationship: party.relationship,
    })),
    endorsements: endorsements.rows,
    renewals: renewals.rows,
  };
}

export async function listPolicies(
  user: AuthUser,
  filters: { status?: string; customerId?: string; policyNumber?: string },
  pagination: { page: number; pageSize: number },
) {
  let scopeClause = 'TRUE';
  const params: unknown[] = [];
  if (user.roles.includes('policyholder') && !user.roles.some((r) => r !== 'policyholder')) {
    params.push(user.id);
    scopeClause = `p.customer_id = $${params.length}`;
  } else if (user.roles.includes('agent') && !user.roles.includes('admin')) {
    params.push(user.id);
    scopeClause = `(q.created_by = $${params.length} OR p.customer_id = $${params.length})`;
  }
  const clauses = [scopeClause];
  const add = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  if (filters.status) clauses.push(`p.status = ${add(filters.status)}`);
  if (filters.customerId) {
    if (!user.roles.some((r) => ['agent', 'underwriter', 'admin', 'finance_officer'].includes(r))) {
      throw new AppError('FORBIDDEN', 'Only staff can filter by customer');
    }
    clauses.push(`p.customer_id = ${add(filters.customerId)}`);
  }
  if (filters.policyNumber) clauses.push(`p.policy_number ILIKE ${add(`%${filters.policyNumber}%`)}`);
  const where = clauses.join(' AND ');
  const count = await getPool().query<{ count: string }>(
    `SELECT count(*) AS count FROM policies p JOIN quotes q ON q.id = p.quote_id WHERE ${where}`,
    params,
  );
  const limit = add(pagination.pageSize);
  const offset = add((pagination.page - 1) * pagination.pageSize);
  const rows = await getPool().query<{ id: string }>(
    `SELECT p.id FROM policies p JOIN quotes q ON q.id = p.quote_id
      WHERE ${where} ORDER BY p.created_at DESC, p.id LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return {
    items: await Promise.all(rows.rows.map((row) => loadPolicyDetail(row.id))),
    total: Number(count.rows[0]?.count ?? 0),
  };
}

export async function getPolicy(user: AuthUser, id: string) {
  const row = await getPool().query<PolicyRowScope>(
    `SELECT p.customer_id, q.created_by AS quote_created_by
       FROM policies p JOIN quotes q ON q.id = p.quote_id WHERE p.id = $1`,
    [id],
  );
  if (!row.rows[0]) throw new AppError('POLICY_NOT_FOUND', 'Policy not found');
  await assertPolicyAccess(user, id, row.rows[0]);
  return (await loadPolicyDetail(id))!;
}

interface CoverageRow {
  id: string;
  code: string;
  name: string;
  limit_amount: string;
  deductible: string;
}

export async function applyEndorsement(
  user: AuthUser,
  policyId: string,
  input: {
    type: 'coverage_change' | 'party_change' | 'address_change';
    effectiveDate: string;
    details: Record<string, unknown>;
  },
  pricing: PricingClient,
  idempotencyKey: string,
  requestId?: string,
): Promise<{ endorsement: Record<string, unknown>; policy: Record<string, unknown>; replay: boolean }> {
  const existing = await getPool().query<{ id: string }>(
    'SELECT id FROM endorsements WHERE idempotency_key = $1',
    [idempotencyKey],
  );
  if (existing.rows[0]) {
    const policy = await loadPolicyDetail(policyId);
    const endorsement = policy?.endorsements.find((entry) => entry.id === existing.rows[0]!.id);
    return { endorsement: endorsement!, policy: policy!, replay: true };
  }

  const result = await withTransaction(async (client) => {
    const policyResult = await client.query<{
      id: string;
      customer_id: string;
      quote_id: string;
      product_version_id: string;
      rule_version_id: string;
      risk_snapshot: Record<string, unknown>;
      status: string;
      effective_from: string;
      effective_to: string;
      premium_total: string;
      current_version: number;
      quote_created_by: string;
    }>(
      `SELECT p.*, q.created_by AS quote_created_by
         FROM policies p JOIN quotes q ON q.id = p.quote_id
        WHERE p.id = $1 FOR UPDATE OF p`,
      [policyId],
    );
    const policy = policyResult.rows[0];
    if (!policy) throw new AppError('POLICY_NOT_FOUND', 'Policy not found');
    if (policy.customer_id !== user.id && policy.quote_created_by !== user.id && !user.roles.includes('admin')) {
      throw new AppError('FORBIDDEN', 'You do not have access to this policy');
    }
    if (policy.status !== 'active') throw new AppError('POLICY_NOT_ACTIVE', 'Policy is not active');
    if (input.effectiveDate < policy.effective_from || input.effectiveDate > policy.effective_to) {
      throw new AppError(
        'ENDORSEMENT_NOT_APPLICABLE',
        'Effective date must fall within the policy period',
      );
    }
    if (input.effectiveDate < new Date().toISOString().slice(0, 10)) {
      throw new AppError('ENDORSEMENT_NOT_APPLICABLE', 'Endorsements cannot be backdated');
    }

    const currentVersion = await client.query<{ coverage_snapshot: Array<Record<string, unknown>> }>(
      `SELECT coverage_snapshot FROM policy_versions
        WHERE policy_id = $1 ORDER BY version DESC LIMIT 1`,
      [policyId],
    );
    const snapshot = currentVersion.rows[0]?.coverage_snapshot ?? [];
    const available = await client.query<CoverageRow>(
      `SELECT id, code, name, limit_amount, deductible FROM coverages
        WHERE product_version_id = $1 ORDER BY code`,
      [policy.product_version_id],
    );
    const availableByCode = new Map(available.rows.map((coverage) => [coverage.code, coverage]));

    let newSnapshot = snapshot;
    if (input.type === 'coverage_change') {
      const code = String(input.details.coverageCode ?? '');
      const coverage = availableByCode.get(code);
      if (!coverage) throw new AppError('BAD_REQUEST', 'Coverage is not part of this product');
      const newLimit = String(input.details.newLimit ?? '');
      if (!/^\d+(\.\d{1,2})?$/.test(newLimit) || Number(newLimit) <= 0) {
        throw new AppError('BAD_REQUEST', 'newLimit must be a positive amount');
      }
      if (Number(newLimit) > Number(coverage.limit_amount)) {
        throw new AppError('BAD_REQUEST', 'newLimit exceeds the product coverage limit');
      }
      newSnapshot = snapshot.map((entry) =>
        entry.code === code ? { ...entry, limit: money(newLimit) } : entry,
      );
      if (!newSnapshot.some((entry) => entry.code === code)) {
        newSnapshot = [
          ...newSnapshot,
          {
            code,
            name: coverage.name,
            limit: money(newLimit),
            deductible: coverage.deductible,
          },
        ];
      }
    }

    const pricingResult = await pricing.calculate({
      productCode: (
        await client.query<{ code: string }>(
          `SELECT prod.code FROM product_versions pv JOIN products prod ON prod.id = pv.product_id
            WHERE pv.id = $1`,
          [policy.product_version_id],
        )
      ).rows[0]!.code,
      ruleVersionId: policy.rule_version_id,
      ruleConfig: (
        await client.query<{ config: Record<string, unknown> }>(
          'SELECT config FROM rule_versions WHERE id = $1',
          [policy.rule_version_id],
        )
      ).rows[0]!.config,
      effectiveFrom: policy.effective_from,
      effectiveTo: policy.effective_to,
      risk: policy.risk_snapshot,
      coverages: newSnapshot.map((entry) => ({
        code: String(entry.code),
        limit: money(String(entry.limit)),
        deductible: money(String(entry.deductible ?? '0')),
      })),
    });
    if (!pricingResult.eligible || !pricingResult.premium) {
      throw new AppError('ENDORSEMENT_NOT_APPLICABLE', 'Updated coverage is not eligible');
    }

    const newPremium = money(pricingResult.premium);
    const delta = new Decimal(newPremium).minus(policy.premium_total).toDecimalPlaces(2).toFixed(2);
    const nextVersion = policy.current_version + 1;
    const versionId = randomUUID();
    await client.query(
      `INSERT INTO policy_versions
        (id, policy_id, version, premium_total, coverage_snapshot, effective_from, effective_to, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        versionId,
        policyId,
        nextVersion,
        newPremium,
        JSON.stringify(newSnapshot),
        policy.effective_from,
        policy.effective_to,
        user.id,
      ],
    );
    for (const component of pricingResult.components) {
      await client.query(
        `INSERT INTO premium_components (policy_version_id, code, amount, calc_basis)
         VALUES ($1,$2,$3,$4)`,
        [versionId, component.code, component.amount, JSON.stringify(component.basis)],
      );
    }
    await client.query(
      `UPDATE policies SET premium_total = $2, current_version = $3, version = version + 1
        WHERE id = $1`,
      [policyId, newPremium, nextVersion],
    );
    const endorsementResult = await client.query(
      `INSERT INTO endorsements
        (policy_id, type, effective_date, delta_premium, details, idempotency_key, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        policyId,
        input.type,
        input.effectiveDate,
        delta,
        JSON.stringify(input.details),
        idempotencyKey,
        user.id,
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'policy.endorsed',
      resourceType: 'policy',
      resourceId: policyId,
      requestId,
      before: { premium: policy.premium_total, version: policy.current_version },
      after: { premium: newPremium, version: nextVersion, delta, endorsementType: input.type },
    });
    return {
      endorsement: {
        id: endorsementResult.rows[0].id,
        type: input.type,
        effectiveDate: input.effectiveDate,
        deltaPremium: delta,
        details: input.details,
        createdAt: endorsementResult.rows[0].created_at,
      },
      policyId,
    };
  });

  const policy = await loadPolicyDetail(result.policyId);
  return { endorsement: result.endorsement, policy: policy!, replay: false };
}

export async function renewPolicy(
  user: AuthUser,
  policyId: string,
  renewalDateInput: string | undefined,
  pricing: PricingClient,
  idempotencyKey: string,
  requestId?: string,
): Promise<{ renewal: Record<string, unknown>; policy: Record<string, unknown>; replay: boolean }> {
  const existing = await getPool().query<{ id: string; new_policy_id: string | null }>(
    'SELECT id, new_policy_id FROM renewals WHERE idempotency_key = $1',
    [idempotencyKey],
  );
  if (existing.rows[0]) {
    const newPolicy = existing.rows[0].new_policy_id
      ? await loadPolicyDetail(existing.rows[0].new_policy_id)
      : null;
    const renewalRow = await getPool().query('SELECT * FROM renewals WHERE id = $1', [
      existing.rows[0].id,
    ]);
    return {
      renewal: renewalRow.rows[0],
      policy: newPolicy!,
      replay: true,
    };
  }

  const result = await withTransaction(async (client) => {
    const original = await client.query<{
      id: string;
      customer_id: string;
      quote_id: string;
      product_version_id: string;
      rule_version_id: string;
      risk_snapshot: Record<string, unknown>;
      status: string;
      effective_to: string;
      premium_total: string;
      quote_created_by: string;
    }>(
      `SELECT p.*, q.created_by AS quote_created_by
         FROM policies p JOIN quotes q ON q.id = p.quote_id
        WHERE p.id = $1 FOR UPDATE OF p`,
      [policyId],
    );
    const policy = original.rows[0];
    if (!policy) throw new AppError('POLICY_NOT_FOUND', 'Policy not found');
    if (policy.customer_id !== user.id && policy.quote_created_by !== user.id && !user.roles.includes('admin')) {
      throw new AppError('FORBIDDEN', 'You do not have access to this policy');
    }
    if (!['active', 'expired'].includes(policy.status)) {
      throw new AppError('RENEWAL_NOT_APPLICABLE', 'Policy cannot be renewed in its current state');
    }

    const renewalDate = renewalDateInput ?? addDays(policy.effective_to, 1);
    if (renewalDate < policy.effective_to) {
      throw new AppError('RENEWAL_NOT_APPLICABLE', 'Renewal date cannot precede policy expiry');
    }
    const daysToExpiry = Math.ceil(
      (new Date(`${policy.effective_to}T00:00:00Z`).getTime() - Date.now()) / 86_400_000,
    );
    if (daysToExpiry > 90) {
      throw new AppError('RENEWAL_NOT_APPLICABLE', 'Renewal is only available within 90 days of expiry');
    }

    const versionSnapshot = await client.query<{ coverage_snapshot: Array<Record<string, unknown>> }>(
      `SELECT coverage_snapshot FROM policy_versions WHERE policy_id = $1 ORDER BY version DESC LIMIT 1`,
      [policyId],
    );
    const coverageSnapshot = versionSnapshot.rows[0]?.coverage_snapshot ?? [];
    const product = await client.query<{ code: string; config: Record<string, unknown>; new_version_id: string | null }>(
      `SELECT prod.code, rv.config,
              (SELECT pv2.id FROM product_versions pv2
                WHERE pv2.product_id = prod.id AND pv2.status = 'active'
                  AND $2::date BETWEEN pv2.effective_from AND pv2.effective_to
                ORDER BY pv2.version DESC LIMIT 1) AS new_version_id
         FROM products prod
         JOIN rule_versions rv ON rv.id = $1
        WHERE prod.id = (SELECT product_id FROM product_versions WHERE id = $3)`,
      [policy.rule_version_id, renewalDate, policy.product_version_id],
    );
    const productRow = product.rows[0];
    if (!productRow?.new_version_id) {
      throw new AppError('RENEWAL_NOT_APPLICABLE', 'No active product version covers the renewal date');
    }

    const pricingResult = await pricing.calculate({
      productCode: productRow.code,
      ruleVersionId: policy.rule_version_id,
      ruleConfig: productRow.config,
      effectiveFrom: renewalDate,
      effectiveTo: addDays(renewalDate, 365),
      risk: policy.risk_snapshot,
      coverages: coverageSnapshot.map((entry) => ({
        code: String(entry.code),
        limit: money(String(entry.limit)),
        deductible: money(String(entry.deductible ?? '0')),
      })),
    });
    if (!pricingResult.eligible || !pricingResult.premium) {
      throw new AppError('RENEWAL_NOT_APPLICABLE', 'Renewal risk is no longer eligible');
    }

    const quoteId = randomUUID();
    await client.query(
      `INSERT INTO quotes
        (id, quote_number, customer_id, created_by, product_version_id, rule_version_id,
         status, risk_snapshot, effective_from, effective_to, premium_total,
         pricing_breakdown, valid_until)
       VALUES ($1,$2,$3,$4,$5,$6,'accepted',$7,$8,$9,$10,$11,now() + interval '30 days')`,
      [
        quoteId,
        `Q-REN-${randomUUID().slice(0, 8).toUpperCase()}`,
        policy.customer_id,
        user.id,
        productRow.new_version_id,
        policy.rule_version_id,
        JSON.stringify(policy.risk_snapshot),
        renewalDate,
        addDays(renewalDate, 365),
        pricingResult.premium,
        JSON.stringify(pricingResult.components),
      ],
    );
    for (const entry of coverageSnapshot) {
      const coverage = await client.query<{ id: string }>(
        `SELECT id FROM coverages WHERE product_version_id = $1 AND code = $2`,
        [productRow.new_version_id, entry.code],
      );
      if (coverage.rows[0]) {
        await client.query(
          `INSERT INTO quote_coverages
            (quote_id, coverage_id, selected_limit, deductible, premium_share)
           VALUES ($1,$2,$3,$4,$5)`,
          [
            quoteId,
            coverage.rows[0].id,
            money(String(entry.limit)),
            money(String(entry.deductible ?? '0')),
            '0.00',
          ],
        );
      }
    }

    const newPolicyId = randomUUID();
    const newNumber = policyNumber();
    await client.query(
      `INSERT INTO policies
        (id, policy_number, quote_id, customer_id, product_version_id, rule_version_id,
         risk_snapshot, status, effective_from, effective_to, premium_total, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,$11)`,
      [
        newPolicyId,
        newNumber,
        quoteId,
        policy.customer_id,
        productRow.new_version_id,
        policy.rule_version_id,
        JSON.stringify(policy.risk_snapshot),
        renewalDate,
        addDays(renewalDate, 365),
        pricingResult.premium,
        user.id,
      ],
    );
    const versionId = randomUUID();
    await client.query(
      `INSERT INTO policy_versions
        (id, policy_id, version, premium_total, coverage_snapshot, effective_from, effective_to, created_by)
       VALUES ($1,$2,1,$3,$4,$5,$6,$7)`,
      [
        versionId,
        newPolicyId,
        pricingResult.premium,
        JSON.stringify(coverageSnapshot),
        renewalDate,
        addDays(renewalDate, 365),
        user.id,
      ],
    );
    for (const component of pricingResult.components) {
      await client.query(
        `INSERT INTO premium_components (policy_version_id, code, amount, calc_basis)
         VALUES ($1,$2,$3,$4)`,
        [versionId, component.code, component.amount, JSON.stringify(component.basis)],
      );
    }
    await client.query(
      `INSERT INTO insured_parties (policy_id, full_name, relationship)
       SELECT $1, full_name, relationship FROM insured_parties WHERE policy_id = $2`,
      [newPolicyId, policyId],
    );
    const renewal = await client.query(
      `INSERT INTO renewals
        (policy_id, renewal_date, quoted_premium, status, new_policy_id, idempotency_key, created_by)
       VALUES ($1,$2,$3,'completed',$4,$5,$6) RETURNING *`,
      [policyId, renewalDate, pricingResult.premium, newPolicyId, idempotencyKey, user.id],
    );
    await client.query(`UPDATE policies SET status = 'expired' WHERE id = $1 AND effective_to < CURRENT_DATE`, [policyId]);
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'policy.renewed',
      resourceType: 'policy',
      resourceId: policyId,
      requestId,
      metadata: { newPolicyId, renewalDate, premium: pricingResult.premium },
    });
    return { renewalId: renewal.rows[0].id, newPolicyId };
  });

  const policy = await loadPolicyDetail(result.newPolicyId);
  const renewal = await getPool().query('SELECT * FROM renewals WHERE id = $1', [result.renewalId]);
  return { renewal: renewal.rows[0], policy: policy!, replay: false };
}
