import { randomUUID } from 'node:crypto';
import { appendAudit } from '../audit/audit.js';
import type { AuthUser } from '../auth/types.js';
import { getPool, withTransaction, type Queryable } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { Decimal, money } from '../lib/money.js';

export interface ClaimScopeRow {
  id: string;
  claimant_id: string;
  quote_created_by: string;
  status: string;
}

function claimNumber(): string {
  return `CLM-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.floor(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000,
  );
}

export async function getClaimScope(id: string): Promise<ClaimScopeRow | null> {
  const result = await getPool().query<ClaimScopeRow>(
    `SELECT c.id, c.claimant_id, c.status, q.created_by AS quote_created_by
       FROM claims c
       JOIN policies p ON p.id = c.policy_id
       JOIN quotes q ON q.id = p.quote_id
      WHERE c.id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function assertClaimAccess(user: AuthUser, claimId: string): Promise<ClaimScopeRow> {
  const row = await getClaimScope(claimId);
  if (!row) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
  if (row.claimant_id === user.id) return row;
  if (
    user.roles.some((role) =>
      ['admin', 'underwriter', 'claims_officer', 'finance_officer'].includes(role),
    )
  ) {
    return row;
  }
  if (user.roles.includes('agent') && row.quote_created_by === user.id) return row;
  throw new AppError('FORBIDDEN', 'You do not have access to this claim');
}

export async function loadClaimDetail(id: string, db: Queryable = getPool()) {
  const result = await db.query(
    `SELECT c.*, p.policy_number, p.customer_id, p.effective_from, p.effective_to,
            p.product_version_id, p.rule_version_id, p.risk_snapshot,
            prod.code AS product_code, prod.name AS product_name,
            u.full_name AS claimant_name, u.email AS claimant_email,
            q.created_by AS quote_created_by
       FROM claims c
       JOIN policies p ON p.id = c.policy_id
       JOIN product_versions pv ON pv.id = p.product_version_id
       JOIN products prod ON prod.id = pv.product_id
       JOIN quotes q ON q.id = p.quote_id
       JOIN users u ON u.id = c.claimant_id
      WHERE c.id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;

  const [documents, decisions, events, appeals, settlement] = await Promise.all([
    db.query(
      `SELECT d.id, d.original_name, d.mime_type, d.size_bytes, d.sha256, d.scan_status,
              d.created_at, cd.document_type, cd.status
         FROM claim_documents cd JOIN documents d ON d.id = cd.document_id
        WHERE cd.claim_id = $1 ORDER BY d.created_at DESC`,
      [id],
    ),
    db.query(
      `SELECT d.*, u.full_name AS decided_by_name
         FROM claim_decisions d JOIN users u ON u.id = d.decided_by
        WHERE d.claim_id = $1 ORDER BY d.version DESC`,
      [id],
    ),
    db.query(
      `SELECT e.id, e.event_type, e.from_status, e.to_status, e.actor_id, e.created_at, e.payload
         FROM claim_events e WHERE e.claim_id = $1 ORDER BY e.created_at`,
      [id],
    ),
    db.query(
      `SELECT a.*, u.full_name AS submitted_by_name
         FROM appeals a JOIN users u ON u.id = a.submitted_by
        WHERE a.claim_id = $1 ORDER BY a.created_at DESC`,
      [id],
    ),
    db.query(
      `SELECT s.*, p.provider, p.provider_ref, p.status AS payment_status, p.id AS payment_id,
              p.failure_code
         FROM settlements s LEFT JOIN payments p ON p.settlement_id = s.id
        WHERE s.claim_id = $1`,
      [id],
    ),
  ]);

  return {
    id: row.id,
    claimNumber: row.claim_number,
    policyId: row.policy_id,
    policyNumber: row.policy_number,
    claimantId: row.claimant_id,
    claimantName: row.claimant_name,
    claimantEmail: row.claimant_email,
    productCode: row.product_code,
    productName: row.product_name,
    status: row.status,
    incidentAt: row.incident_at,
    reportedAt: row.reported_at,
    claimType: row.claim_type,
    claimedAmount: row.claimed_amount,
    approvedAmount: row.approved_amount,
    currency: row.currency,
    description: row.description,
    duplicateOfClaimId: row.duplicate_of_claim_id,
    assignedTo: row.assigned_to,
    currentDecisionId: row.current_decision_id,
    version: row.version,
    createdAt: row.created_at,
    policy: {
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
      risk: row.risk_snapshot,
    },
    documents: documents.rows.map((document) => ({
      id: document.id,
      originalName: document.original_name,
      mimeType: document.mime_type,
      sizeBytes: Number(document.size_bytes),
      sha256: document.sha256,
      scanStatus: document.scan_status,
      documentType: document.document_type,
      linkStatus: document.status,
      createdAt: document.created_at,
    })),
    decisions: decisions.rows.map((decision) => ({
      id: decision.id,
      version: decision.version,
      decision: decision.decision,
      approvedAmount: decision.approved_amount,
      deductibleApplied: decision.deductible_applied,
      reasonCodes: decision.reason_codes,
      notes: decision.notes,
      decidedBy: decision.decided_by,
      decidedByName: decision.decided_by_name,
      decidedAt: decision.decided_at,
      supersededBy: decision.superseded_by,
    })),
    events: events.rows.map((event) => ({
      id: event.id,
      type: event.event_type,
      fromStatus: event.from_status,
      toStatus: event.to_status,
      actorId: event.actor_id,
      createdAt: event.created_at,
      payload: event.payload,
    })),
    appeals: appeals.rows.map((appeal) => ({
      id: appeal.id,
      decisionId: appeal.decision_id,
      grounds: appeal.grounds,
      status: appeal.status,
      submittedBy: appeal.submitted_by,
      submittedByName: appeal.submitted_by_name,
      reviewerId: appeal.reviewer_id,
      outcomeNotes: appeal.outcome_notes,
      createdAt: appeal.created_at,
      decidedAt: appeal.decided_at,
    })),
    settlement: settlement.rows[0]
      ? {
          id: settlement.rows[0].id,
          decisionId: settlement.rows[0].decision_id,
          amount: settlement.rows[0].amount,
          status: settlement.rows[0].status,
          paidAt: settlement.rows[0].paid_at,
          paymentId: settlement.rows[0].payment_id,
          provider: settlement.rows[0].provider,
          providerRef: settlement.rows[0].provider_ref,
          paymentStatus: settlement.rows[0].payment_status,
          failureCode: settlement.rows[0].failure_code,
        }
      : null,
  };
}

export async function createClaim(
  user: AuthUser,
  input: {
    policyId: string;
    incidentAt: string;
    claimType: string;
    claimedAmount: string;
    description: string;
  },
  requestId?: string,
) {
  if (!user.roles.some((role) => ['policyholder', 'agent', 'admin'].includes(role))) {
    throw new AppError('FORBIDDEN', 'Role cannot submit claims');
  }
  if (input.incidentAt > today()) {
    throw new AppError('BAD_REQUEST', 'Incident date cannot be in the future');
  }

  const claimId = await withTransaction(async (client) => {
    const policyResult = await client.query<{
      id: string;
      customer_id: string;
      quote_created_by: string;
      status: string;
      effective_from: string;
      effective_to: string;
      product_version_id: string;
      risk_snapshot: Record<string, unknown>;
      claim_reporting_window_days: number;
    }>(
      `SELECT p.id, p.customer_id, p.status, p.effective_from, p.effective_to,
              p.product_version_id, p.risk_snapshot,
              q.created_by AS quote_created_by,
              COALESCE((rv.config->>'claim_reporting_window_days')::int, 90) AS claim_reporting_window_days
         FROM policies p
         JOIN quotes q ON q.id = p.quote_id
         JOIN rule_versions rv ON rv.id = p.rule_version_id
        WHERE p.id = $1 FOR UPDATE OF p`,
      [input.policyId],
    );
    const policy = policyResult.rows[0];
    if (!policy) throw new AppError('POLICY_NOT_FOUND', 'Policy not found');
    if (
      policy.customer_id !== user.id &&
      policy.quote_created_by !== user.id &&
      !user.roles.includes('admin')
    ) {
      throw new AppError('FORBIDDEN', 'You do not have access to this policy');
    }
    if (policy.status === 'cancelled') {
      throw new AppError('CLAIM_NOT_ELIGIBLE', 'Policy was cancelled');
    }
    if (input.incidentAt < policy.effective_from || input.incidentAt > policy.effective_to) {
      throw new AppError(
        'CLAIM_NOT_ELIGIBLE',
        'Incident date is outside the policy effective period',
      );
    }
    if (daysBetween(input.incidentAt, today()) > policy.claim_reporting_window_days) {
      throw new AppError(
        'CLAIM_NOT_ELIGIBLE',
        `Claims must be reported within ${policy.claim_reporting_window_days} days of the incident`,
      );
    }

    const coverage = await client.query<{
      code: string;
      name: string;
      limit_amount: string;
      deductible: string;
      exclusions: string[];
    }>(
      `SELECT code, name, limit_amount, deductible, exclusions
         FROM coverages WHERE product_version_id = $1 AND code = $2`,
      [policy.product_version_id, input.claimType],
    );
    const coverageRow = coverage.rows[0];
    if (!coverageRow) {
      throw new AppError('CLAIM_NOT_ELIGIBLE', 'Incident type is not covered by this policy');
    }
    const usage = String(policy.risk_snapshot.usage ?? '');
    if (Array.isArray(coverageRow.exclusions) && coverageRow.exclusions.includes(usage)) {
      throw new AppError('CLAIM_NOT_ELIGIBLE', 'The policy excludes this use or incident');
    }
    if (!/^\d+(\.\d{1,2})?$/.test(input.claimedAmount)) {
      throw new AppError('BAD_REQUEST', 'claimedAmount must be a positive decimal amount');
    }
    const claimed = money(input.claimedAmount);
    if (new Decimal(claimed).lessThanOrEqualTo(0)) {
      throw new AppError('BAD_REQUEST', 'claimedAmount must be greater than zero');
    }
    if (new Decimal(claimed).greaterThan(coverageRow.limit_amount)) {
      throw new AppError(
        'CLAIM_NOT_ELIGIBLE',
        `Claimed amount exceeds the ${coverageRow.name} limit of ${coverageRow.limit_amount}`,
      );
    }

    const duplicate = await client.query<{ id: string; claim_number: string }>(
      `SELECT id, claim_number FROM claims
        WHERE policy_id = $1 AND claimant_id = $2 AND incident_at = $3
          AND claimed_amount = $4 AND status <> 'withdrawn'
        LIMIT 1`,
      [policy.id, policy.customer_id, input.incidentAt, claimed],
    );
    if (duplicate.rows[0]) {
      throw new AppError('DUPLICATE_CLAIM', 'A claim for this incident already exists', {
        details: {
          existingClaimId: duplicate.rows[0].id,
          existingClaimNumber: duplicate.rows[0].claim_number,
        },
      });
    }

    const id = randomUUID();
    await client.query(
      `INSERT INTO claims
        (id, claim_number, policy_id, claimant_id, status, incident_at, claim_type,
         claimed_amount, description)
       VALUES ($1,$2,$3,$4,'submitted',$5,$6,$7,$8)`,
      [
        id,
        claimNumber(),
        policy.id,
        policy.customer_id,
        input.incidentAt,
        input.claimType,
        claimed,
        input.description,
      ],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.submitted',NULL,'submitted',$2,$3,$4)`,
      [id, user.id, requestId ?? null, JSON.stringify({ claimedAmount: claimed })],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'claim.submitted',
      resourceType: 'claim',
      resourceId: id,
      requestId,
      after: {
        policyId: policy.id,
        claimType: input.claimType,
        claimedAmount: claimed,
        incidentAt: input.incidentAt,
      },
    });
    await evaluateCompleteness(client, id, user.id, requestId);
    return id;
  });

  return (await loadClaimDetail(claimId))!;
}

async function evaluateCompleteness(
  client: import('pg').PoolClient,
  claimId: string,
  actorId: string,
  requestId?: string,
): Promise<void> {
  const claimResult = await client.query<{
    status: string;
    assigned_to: string | null;
    duplicate_of_claim_id: string | null;
  }>('SELECT status, assigned_to, duplicate_of_claim_id FROM claims WHERE id = $1 FOR UPDATE', [
    claimId,
  ]);
  const claim = claimResult.rows[0];
  if (!claim) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
  if (['settled', 'withdrawn', 'approved', 'partially_approved', 'rejected'].includes(claim.status)) {
    return;
  }
  const docs = await client.query<{ count: string }>(
    `SELECT count(*) AS count FROM claim_documents cd JOIN documents d ON d.id = cd.document_id
      WHERE cd.claim_id = $1 AND cd.status <> 'rejected' AND d.scan_status = 'clean'`,
    [claimId],
  );
  const hasEvidence = Number(docs.rows[0]?.count ?? 0) > 0;
  const nextStatus = hasEvidence ? 'under_review' : 'information_requested';
  let assignedTo = claim.assigned_to;

  if (nextStatus === 'under_review' && !assignedTo) {
    const officer = await client.query<{ id: string }>(
      `SELECT u.id
         FROM users u JOIN user_roles ur ON ur.user_id = u.id
        WHERE ur.role_code = 'claims_officer' AND u.status = 'active'
        ORDER BY (SELECT count(*) FROM claims c WHERE c.assigned_to = u.id
                   AND c.status IN ('under_review','information_requested','appealed')) ASC
        LIMIT 1`,
    );
    assignedTo = officer.rows[0]?.id ?? null;
  }

  if (claim.status !== nextStatus) {
    await client.query(
      `UPDATE claims SET status = $2, assigned_to = $3, version = version + 1, updated_at = now()
        WHERE id = $1`,
      [claimId, nextStatus, assignedTo],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.completeness_checked',$2,$3,$4,$5,$6)`,
      [
        claimId,
        claim.status,
        nextStatus,
        actorId,
        requestId ?? null,
        JSON.stringify({ hasEvidence, assignedTo }),
      ],
    );
    await appendAudit(client, {
      actorId,
      action: 'claim.completeness_checked',
      resourceType: 'claim',
      resourceId: claimId,
      requestId,
      before: { status: claim.status },
      after: { status: nextStatus, hasEvidence, assignedTo },
    });
  }
}

export async function runCompleteness(
  user: AuthUser,
  claimId: string,
  requestId?: string,
): Promise<Record<string, unknown>> {
  await withTransaction(async (client) => {
    const scope = await client.query<ClaimScopeRow>(
      `SELECT c.claimant_id, c.status, q.created_by AS quote_created_by
         FROM claims c JOIN policies p ON p.id = c.policy_id
         JOIN quotes q ON q.id = p.quote_id WHERE c.id = $1 FOR UPDATE OF c`,
      [claimId],
    );
    if (!scope.rows[0]) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
    await evaluateCompleteness(client, claimId, user.id, requestId);
  });
  return (await loadClaimDetail(claimId))!;
}

export async function assignClaim(
  user: AuthUser,
  claimId: string,
  assigneeId: string | undefined,
  requestId?: string,
) {
  return withTransaction(async (client) => {
    const claim = await client.query<{
      status: string;
      assigned_to: string | null;
    }>('SELECT status, assigned_to FROM claims WHERE id = $1 FOR UPDATE', [claimId]);
    if (!claim.rows[0]) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
    const current = claim.rows[0];
    if (!['under_review', 'information_requested', 'appealed'].includes(current.status)) {
      throw new AppError('CLAIM_NOT_REVIEWABLE', 'Claim cannot be assigned in its current state');
    }
    const target = assigneeId ?? user.id;
    if (current.assigned_to && current.assigned_to !== target && !user.roles.includes('admin')) {
      throw new AppError('FORBIDDEN', 'Claim is already assigned to another officer');
    }
    const officer = await client.query<{ id: string }>(
      `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id
        WHERE u.id = $1 AND ur.role_code = 'claims_officer' AND u.status = 'active'`,
      [target],
    );
    if (!officer.rows[0]) throw new AppError('BAD_REQUEST', 'Assignee must be an active claims officer');

    await client.query(
      `UPDATE claims SET assigned_to = $2, status = 'under_review', version = version + 1,
              updated_at = now() WHERE id = $1`,
      [claimId, target],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.assigned',$2,'under_review',$3,$4,$5)`,
      [claimId, current.status, user.id, requestId ?? null, JSON.stringify({ assigneeId: target })],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'claim.assigned',
      resourceType: 'claim',
      resourceId: claimId,
      requestId,
      after: { assigneeId: target, status: 'under_review' },
    });
    return loadClaimDetail(claimId, client);
  });
}

export async function recordDecision(
  user: AuthUser,
  claimId: string,
  input: {
    decision: 'approved' | 'partially_approved' | 'rejected';
    approvedAmount?: string;
    reasonCodes: string[];
    notes?: string;
  },
  requestId?: string,
) {
  return withTransaction(async (client) => {
    const claimResult = await client.query<{
      id: string;
      status: string;
      assigned_to: string | null;
      claimed_amount: string;
      claim_type: string;
      duplicate_of_claim_id: string | null;
      policy_id: string;
      product_version_id: string;
      effective_from: string;
      effective_to: string;
      incident_at: string;
    }>(
      `SELECT c.*, p.product_version_id, p.effective_from, p.effective_to
         FROM claims c JOIN policies p ON p.id = c.policy_id
        WHERE c.id = $1 FOR UPDATE OF c`,
      [claimId],
    );
    const claim = claimResult.rows[0];
    if (!claim) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
    if (claim.status !== 'under_review') {
      throw new AppError('CLAIM_NOT_REVIEWABLE', 'Claim is not under review');
    }
    if (claim.assigned_to && claim.assigned_to !== user.id && !user.roles.includes('admin')) {
      throw new AppError('FORBIDDEN', 'Only the assigned claims officer can decide this claim');
    }
    if (claim.duplicate_of_claim_id && input.decision !== 'rejected') {
      throw new AppError('CLAIM_NOT_ELIGIBLE', 'A linked duplicate claim cannot be approved');
    }
    if (claim.incident_at < claim.effective_from || claim.incident_at > claim.effective_to) {
      throw new AppError('CLAIM_NOT_ELIGIBLE', 'Incident is outside the policy period');
    }
    if (input.decision === 'rejected' && input.reasonCodes.length === 0) {
      throw new AppError('BAD_REQUEST', 'At least one reason code is required for rejection');
    }

    const coverage = await client.query<{ limit_amount: string; deductible: string }>(
      `SELECT limit_amount, deductible FROM coverages
        WHERE product_version_id = $1 AND code = $2`,
      [claim.product_version_id, claim.claim_type],
    );
    if (!coverage.rows[0]) throw new AppError('CLAIM_NOT_ELIGIBLE', 'Coverage is not available');
    const coverageRow = coverage.rows[0];
    const maxPayable = Decimal.max(
      new Decimal(claim.claimed_amount).minus(coverageRow.deductible),
      0,
    ).toDecimalPlaces(2);

    let approvedAmount = '0.00';
    const deductibleApplied = coverageRow.deductible;
    if (input.decision === 'approved') {
      approvedAmount = maxPayable.toFixed(2);
    } else if (input.decision === 'partially_approved') {
      if (!input.approvedAmount || !/^\d+(\.\d{1,2})?$/.test(input.approvedAmount)) {
        throw new AppError('BAD_REQUEST', 'approvedAmount is required for partial approval');
      }
      const requested = new Decimal(input.approvedAmount);
      if (requested.lessThanOrEqualTo(0) || requested.greaterThan(maxPayable)) {
        throw new AppError(
          'BAD_REQUEST',
          `approvedAmount must be between 0.01 and ${maxPayable.toFixed(2)}`,
        );
      }
      approvedAmount = requested.toDecimalPlaces(2).toFixed(2);
    }

    const nextStatus = input.decision;
    const versionResult = await client.query<{ next_version: number }>(
      'SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM claim_decisions WHERE claim_id = $1',
      [claimId],
    );
    const nextVersion = versionResult.rows[0]!.next_version;
    const decisionId = randomUUID();

    await client.query(
      `UPDATE claim_decisions SET superseded_by = $2
        WHERE claim_id = $1 AND superseded_by IS NULL`,
      [claimId, decisionId],
    );
    await client.query(
      `INSERT INTO claim_decisions
        (id, claim_id, version, decision, approved_amount, deductible_applied,
         reason_codes, notes, decided_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        decisionId,
        claimId,
        nextVersion,
        input.decision,
        approvedAmount,
        deductibleApplied,
        input.reasonCodes,
        input.notes ?? null,
        user.id,
      ],
    );
    await client.query(
      `UPDATE claims SET status = $2, approved_amount = $3, current_decision_id = $4,
              version = version + 1, updated_at = now()
        WHERE id = $1`,
      [claimId, nextStatus, approvedAmount, decisionId],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.decided','under_review',$2,$3,$4,$5)`,
      [
        claimId,
        nextStatus,
        user.id,
        requestId ?? null,
        JSON.stringify({
          decisionId,
          decision: input.decision,
          approvedAmount,
          deductibleApplied,
          reasonCodes: input.reasonCodes,
        }),
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'claim.decided',
      resourceType: 'claim',
      resourceId: claimId,
      requestId,
      after: {
        decisionId,
        decision: input.decision,
        approvedAmount,
        deductibleApplied,
        reasonCodes: input.reasonCodes,
      },
    });
    return loadClaimDetail(claimId, client);
  });
}

export async function submitAppeal(
  user: AuthUser,
  claimId: string,
  input: { grounds: string },
  requestId?: string,
) {
  return withTransaction(async (client) => {
    const claim = await client.query<{
      claimant_id: string;
      status: string;
      current_decision_id: string | null;
    }>('SELECT claimant_id, status, current_decision_id FROM claims WHERE id = $1 FOR UPDATE', [
      claimId,
    ]);
    const row = claim.rows[0];
    if (!row) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
    if (row.claimant_id !== user.id && !user.roles.includes('admin')) {
      throw new AppError('FORBIDDEN', 'Only the claimant can appeal this decision');
    }
    if (!['approved', 'partially_approved', 'rejected'].includes(row.status)) {
      throw new AppError('CLAIM_NOT_REVIEWABLE', 'Claim is not in an appealable state');
    }
    if (!row.current_decision_id) throw new AppError('DECISION_NOT_FOUND', 'No decision to appeal');

    const decision = await client.query<{ decided_at: Date; decided_by: string }>(
      'SELECT decided_at, decided_by FROM claim_decisions WHERE id = $1',
      [row.current_decision_id],
    );
    const decidedRow = decision.rows[0];
    if (!decidedRow) throw new AppError('DECISION_NOT_FOUND', 'No decision to appeal');
    const appealDays = Math.floor((Date.now() - decidedRow.decided_at.getTime()) / 86_400_000);
    if (appealDays > 14) {
      throw new AppError('APPEAL_WINDOW_CLOSED', 'The 14-day appeal window has closed');
    }
    const existing = await client.query(
      'SELECT 1 FROM appeals WHERE claim_id = $1 AND decision_id = $2',
      [claimId, row.current_decision_id],
    );
    if (existing.rowCount) {
      throw new AppError('APPEAL_NOT_ALLOWED', 'This decision has already been appealed');
    }

    const appeal = await client.query(
      `INSERT INTO appeals (claim_id, decision_id, grounds, submitted_by)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [claimId, row.current_decision_id, input.grounds, user.id],
    );
    await client.query(
      `UPDATE claims SET status = 'appealed', version = version + 1, updated_at = now() WHERE id = $1`,
      [claimId],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.appealed',$2,'appealed',$3,$4,$5)`,
      [
        claimId,
        row.status,
        user.id,
        requestId ?? null,
        JSON.stringify({ appealId: appeal.rows[0].id, grounds: input.grounds }),
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'claim.appealed',
      resourceType: 'claim',
      resourceId: claimId,
      requestId,
      after: { appealId: appeal.rows[0].id, decisionId: row.current_decision_id },
    });
    return loadClaimDetail(claimId, client);
  });
}

export async function decideAppeal(
  user: AuthUser,
  appealId: string,
  input: { outcome: 'upheld' | 'overturned'; notes?: string },
  requestId?: string,
) {
  return withTransaction(async (client) => {
    const appealResult = await client.query<{
      id: string;
      claim_id: string;
      decision_id: string;
      status: string;
      decided_by: string;
      claim_status: string;
    }>(
      `SELECT a.id, a.claim_id, a.decision_id, a.status, d.decided_by, c.status AS claim_status
         FROM appeals a
         JOIN claim_decisions d ON d.id = a.decision_id
         JOIN claims c ON c.id = a.claim_id
        WHERE a.id = $1 FOR UPDATE OF a, c`,
      [appealId],
    );
    const appeal = appealResult.rows[0];
    if (!appeal) throw new AppError('APPEAL_NOT_FOUND', 'Appeal not found');
    if (appeal.status !== 'submitted') {
      throw new AppError('APPEAL_NOT_ALLOWED', 'Appeal has already been decided');
    }
    if (appeal.decided_by === user.id) {
      throw new AppError('FORBIDDEN', 'The original decision maker cannot review this appeal');
    }
    if (appeal.claim_status === 'settled') {
      throw new AppError('CLAIM_ALREADY_SETTLED', 'A settled claim cannot be appealed');
    }

    const nextClaimStatus =
      input.outcome === 'overturned'
        ? 'under_review'
        : appeal.claim_status === 'appealed'
          ? 'rejected'
          : appeal.claim_status;
    await client.query(
      `UPDATE appeals SET status = $2, reviewer_id = $3, outcome_notes = $4, decided_at = now()
        WHERE id = $1`,
      [appealId, input.outcome, user.id, input.notes ?? null],
    );
    await client.query(
      `UPDATE claims SET status = $2, assigned_to = CASE WHEN $2 = 'under_review' THEN $3 ELSE assigned_to END,
              version = version + 1, updated_at = now()
        WHERE id = $1`,
      [appeal.claim_id, nextClaimStatus, user.id],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.appeal_decided','appealed',$2,$3,$4,$5)`,
      [
        appeal.claim_id,
        nextClaimStatus,
        user.id,
        requestId ?? null,
        JSON.stringify({ appealId, outcome: input.outcome }),
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'claim.appeal_decided',
      resourceType: 'claim',
      resourceId: appeal.claim_id,
      requestId,
      after: { appealId, outcome: input.outcome, claimStatus: nextClaimStatus },
    });
    return loadClaimDetail(appeal.claim_id, client);
  });
}

export async function listClaims(
  user: AuthUser,
  filters: {
    status?: string;
    policyId?: string;
    claimantId?: string;
    assignedToMe?: boolean;
    claimNumber?: string;
  },
  pagination: { page: number; pageSize: number },
) {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const add = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (user.roles.includes('policyholder') && !user.roles.some((r) => r !== 'policyholder')) {
    clauses.push(`c.claimant_id = ${add(user.id)}`);
  } else if (user.roles.includes('agent') && !user.roles.includes('admin')) {
    clauses.push(`q.created_by = ${add(user.id)}`);
  } else if (user.roles.includes('finance_officer')) {
    clauses.push(`c.status IN ('approved','partially_approved','appealed','settlement_pending','settled')`);
  } else if (!user.roles.some((r) => ['admin', 'underwriter', 'claims_officer'].includes(r))) {
    throw new AppError('FORBIDDEN', 'Role cannot access claims');
  }

  if (filters.status) clauses.push(`c.status = ${add(filters.status)}`);
  if (filters.policyId) clauses.push(`c.policy_id = ${add(filters.policyId)}`);
  if (filters.claimNumber) clauses.push(`c.claim_number ILIKE ${add(`%${filters.claimNumber}%`)}`);
  if (filters.claimantId) {
    if (!user.roles.some((r) => ['admin', 'claims_officer', 'underwriter', 'finance_officer'].includes(r))) {
      throw new AppError('FORBIDDEN', 'Only staff can filter by claimant');
    }
    clauses.push(`c.claimant_id = ${add(filters.claimantId)}`);
  }
  if (filters.assignedToMe) clauses.push(`c.assigned_to = ${add(user.id)}`);
  const where = clauses.length > 0 ? clauses.join(' AND ') : 'TRUE';

  const count = await getPool().query<{ count: string }>(
    `SELECT count(*) AS count FROM claims c JOIN policies p ON p.id = c.policy_id
       JOIN quotes q ON q.id = p.quote_id WHERE ${where}`,
    params,
  );
  const limit = add(pagination.pageSize);
  const offset = add((pagination.page - 1) * pagination.pageSize);
  const rows = await getPool().query<{ id: string }>(
    `SELECT c.id FROM claims c JOIN policies p ON p.id = c.policy_id
       JOIN quotes q ON q.id = p.quote_id WHERE ${where}
      ORDER BY c.created_at DESC, c.id LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return {
    items: await Promise.all(rows.rows.map((row) => loadClaimDetail(row.id))),
    total: Number(count.rows[0]?.count ?? 0),
  };
}

export { evaluateCompleteness };
