import { randomUUID } from 'node:crypto';
import { appendAudit } from '../audit/audit.js';
import type { AuthUser } from '../auth/types.js';
import { getPool, withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { money } from '../lib/money.js';
import type { PaymentClient } from '../integrations/payment.js';
import { assertClaimAccess, loadClaimDetail } from './claims.js';

export interface SettlementInput {
  claimId: string;
  amount?: string;
  notes?: string;
}

/**
 * Creates a settlement for an approved claim exactly once.
 *
 * Concurrency: the claim row is locked FOR UPDATE, and settlements has UNIQUE
 * constraints on claim_id and decision_id. Two concurrent requests can never
 * create two settlements for the same approved decision.
 */
export async function createSettlement(
  user: AuthUser,
  input: SettlementInput,
  idempotencyKey: string,
  requestId?: string,
) {
  const existing = await getPool().query('SELECT * FROM settlements WHERE idempotency_key = $1', [
    idempotencyKey,
  ]);
  if (existing.rows[0]) {
    return {
      settlement: serializeSettlement(existing.rows[0]),
      claim: await loadClaimDetail(input.claimId),
      replay: true,
    };
  }

  await assertClaimAccess(user, input.claimId);
  if (!user.roles.some((role) => ['finance_officer', 'admin'].includes(role))) {
    throw new AppError('FORBIDDEN', 'Only finance officers can create settlements');
  }

  const result = await withTransaction(async (client) => {
    const claimResult = await client.query<{
      id: string;
      status: string;
      approved_amount: string | null;
      current_decision_id: string | null;
    }>(
      `SELECT id, status, approved_amount, current_decision_id
         FROM claims WHERE id = $1 FOR UPDATE`,
      [input.claimId],
    );
    const claim = claimResult.rows[0];
    if (!claim) throw new AppError('CLAIM_NOT_FOUND', 'Claim not found');
    const prior = await client.query('SELECT 1 FROM settlements WHERE claim_id = $1', [claim.id]);
    if (prior.rowCount) {
      throw new AppError('CLAIM_ALREADY_SETTLED', 'Claim already has a settlement');
    }
    if (!['approved', 'partially_approved'].includes(claim.status)) {
      throw new AppError(
        'SETTLEMENT_NOT_ALLOWED',
        'Only approved or partially approved claims can be settled',
      );
    }
    if (!claim.current_decision_id || !claim.approved_amount) {
      throw new AppError('DECISION_NOT_FOUND', 'Claim has no live approval decision');
    }

    const decision = await client.query<{ approved_amount: string; decision: string }>(
      'SELECT approved_amount, decision FROM claim_decisions WHERE id = $1',
      [claim.current_decision_id],
    );
    const liveDecision = decision.rows[0];
    if (!liveDecision) throw new AppError('DECISION_NOT_FOUND', 'Approval decision not found');
    if (!['approved', 'partially_approved'].includes(liveDecision.decision)) {
      throw new AppError('SETTLEMENT_NOT_ALLOWED', 'Decision is not an approval');
    }

    const approved = money(liveDecision.approved_amount);
    const requested = input.amount ? money(input.amount) : approved;
    if (requested !== approved) {
      throw new AppError(
        'SETTLEMENT_NOT_ALLOWED',
        `Settlement amount must equal the approved amount of ${approved}`,
      );
    }

    const settlementId = randomUUID();
    const inserted = await client.query(
      `INSERT INTO settlements
        (id, claim_id, decision_id, amount, status, idempotency_key, approved_by)
       VALUES ($1,$2,$3,$4,'pending',$5,$6) RETURNING *`,
      [settlementId, claim.id, claim.current_decision_id, approved, idempotencyKey, user.id],
    );
    await client.query(
      `UPDATE claims SET status = 'settlement_pending', version = version + 1, updated_at = now()
        WHERE id = $1`,
      [claim.id],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.settlement_created',$2,'settlement_pending',$3,$4,$5)`,
      [
        claim.id,
        claim.status,
        user.id,
        requestId ?? null,
        JSON.stringify({ settlementId, amount: approved }),
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'settlement.created',
      resourceType: 'settlement',
      resourceId: settlementId,
      requestId,
      after: { claimId: claim.id, decisionId: claim.current_decision_id, amount: approved },
    });
    return inserted.rows[0];
  });

  return {
    settlement: serializeSettlement(result),
    claim: await loadClaimDetail(input.claimId),
    replay: false,
  };
}

function serializeSettlement(row: Record<string, unknown>) {
  return {
    id: row.id,
    claimId: row.claim_id,
    decisionId: row.decision_id,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    approvedBy: row.approved_by,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Executes a payout for a pending settlement.
 *
 * Concurrency: settlement row is locked FOR UPDATE; a successful payment is
 * unique per settlement, and the payment idempotency key is unique, so retries
 * and concurrent workers converge on exactly one successful payout.
 */
export async function paySettlement(
  user: AuthUser,
  settlementId: string,
  paymentClient: PaymentClient,
  idempotencyKey: string,
  requestId?: string,
) {
  if (!user.roles.some((role) => ['finance_officer', 'admin'].includes(role))) {
    throw new AppError('FORBIDDEN', 'Only finance officers can pay settlements');
  }

  const settlementResult = await getPool().query<{
    id: string;
    claim_id: string;
    amount: string;
    status: string;
    currency: 'USD';
  }>('SELECT id, claim_id, amount, status, currency FROM settlements WHERE id = $1', [settlementId]);
  const settlement = settlementResult.rows[0];
  if (!settlement) throw new AppError('NOT_FOUND', 'Settlement not found');
  if (settlement.status === 'paid') {
    const paid = await getPool().query(`SELECT * FROM payments WHERE settlement_id = $1 AND status = 'succeeded'`, [
      settlementId,
    ]);
    return { settlement: serializeSettlement({ ...settlement }), payment: paid.rows[0], replay: true };
  }

  const existingPayment = await getPool().query<{
    id: string;
    settlement_id: string;
    idempotency_key: string;
    status: string;
  }>('SELECT id, settlement_id, idempotency_key, status FROM payments WHERE idempotency_key = $1', [
    idempotencyKey,
  ]);
  if (existingPayment.rows[0]) {
    if (existingPayment.rows[0].settlement_id !== settlementId) {
      throw new AppError(
        'IDEMPOTENCY_CONFLICT',
        'This idempotency key was already used for a different settlement',
      );
    }
    if (existingPayment.rows[0].status === 'succeeded') {
      return {
        settlement: serializeSettlement(settlement),
        payment: existingPayment.rows[0],
        replay: true,
      };
    }
  }

  const paymentId = randomUUID();
  const prepared = await withTransaction(async (client) => {
    const locked = await client.query<{ status: string; amount: string }>(
      'SELECT status, amount FROM settlements WHERE id = $1 FOR UPDATE',
      [settlementId],
    );
    if (!locked.rows[0]) throw new AppError('NOT_FOUND', 'Settlement not found');
    if (locked.rows[0].status === 'paid') {
      const paid = await client.query<{ id: string; idempotency_key: string }>(
        `SELECT id, idempotency_key FROM payments
          WHERE settlement_id = $1 AND status = 'succeeded' LIMIT 1`,
        [settlementId],
      );
      return {
        rowId: paid.rows[0]?.id ?? paymentId,
        providerKey: paid.rows[0]?.idempotency_key ?? idempotencyKey,
      };
    }

    // One logical payout per settlement: a different caller key reuses the
    // existing payment row instead of creating a second payout.
    const existing = await client.query<{
      id: string;
      status: string;
      idempotency_key: string;
    }>(
      `SELECT id, status, idempotency_key FROM payments
        WHERE settlement_id = $1 ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
      [settlementId],
    );
    let rowId: string = paymentId;
    let providerKey: string = idempotencyKey;
    if (existing.rows[0]) {
      rowId = existing.rows[0].id;
      providerKey = existing.rows[0].idempotency_key;
      if (existing.rows[0].status === 'failed') {
        await client.query(
          `UPDATE payments SET status = 'pending', failure_code = NULL WHERE id = $1`,
          [rowId],
        );
      }
    } else {
      await client.query(
        `INSERT INTO payments (id, settlement_id, provider, amount, currency, status, idempotency_key)
         VALUES ($1,$2,'pending',$3,$4,'pending',$5)`,
        [paymentId, settlementId, settlement.amount, settlement.currency, idempotencyKey],
      );
    }
    await client.query(
      `UPDATE settlements SET status = 'processing' WHERE id = $1 AND status <> 'paid'`,
      [settlementId],
    );
    return { rowId, providerKey };
  });

  const paymentRowId = prepared.rowId;

  let payout;
  try {
    payout = await paymentClient.createPayout({
      settlementId,
      claimId: settlement.claim_id,
      amount: money(settlement.amount),
      currency: 'USD',
      idempotencyKey: prepared.providerKey,
    });
  } catch (err) {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE payments SET status = 'failed', failure_code = 'PROVIDER_ERROR' WHERE id = $1 AND status = 'pending'`,
        [paymentRowId],
      );
      await client.query(`UPDATE settlements SET status = 'failed' WHERE id = $1 AND status <> 'paid'`, [
        settlementId,
      ]);
      await appendAudit(client, {
        actorId: user.id,
        action: 'settlement.payment_failed',
        resourceType: 'settlement',
        resourceId: settlementId,
        requestId,
        metadata: { paymentId: paymentRowId },
      });
    });
    throw err;
  }

  const payment = await withTransaction(async (client) => {
    // Lock order matches the preparation transaction (settlement, then
    // payment) so concurrent payouts cannot deadlock.
    const settled = await client.query<{ status: string }>(
      'SELECT status FROM settlements WHERE id = $1 FOR UPDATE',
      [settlementId],
    );
    if (settled.rows[0]?.status === 'paid') {
      const paid = await client.query('SELECT * FROM payments WHERE id = $1', [paymentRowId]);
      if (paid.rows[0]) return paid.rows[0];
    }
    const current = await client.query<{ status: string }>(
      'SELECT status FROM payments WHERE id = $1 FOR UPDATE',
      [paymentRowId],
    );
    if (current.rows[0]?.status === 'succeeded') {
      const row = await client.query('SELECT * FROM payments WHERE id = $1', [paymentRowId]);
      return row.rows[0];
    }
    const updated = await client.query(
      `UPDATE payments
          SET provider = $2, provider_ref = $3, amount = $4, status = 'succeeded'
        WHERE id = $1 RETURNING *`,
      [paymentRowId, payout.provider, payout.providerRef, settlement.amount],
    );
    await client.query(
      `UPDATE settlements SET status = 'paid', paid_at = now() WHERE id = $1 AND status <> 'paid'`,
      [settlementId],
    );
    await client.query(
      `UPDATE claims SET status = 'settled', version = version + 1, updated_at = now() WHERE id = $1`,
      [settlement.claim_id],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, request_id, payload)
       VALUES ($1,'claim.settled','settlement_pending','settled',$2,$3,$4)`,
      [
        settlement.claim_id,
        user.id,
        requestId ?? null,
        JSON.stringify({ settlementId, paymentId: paymentRowId, amount: settlement.amount }),
      ],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'settlement.paid',
      resourceType: 'settlement',
      resourceId: settlementId,
      requestId,
      after: {
        amount: settlement.amount,
        paymentId: paymentRowId,
        providerRef: payout.providerRef,
      },
    });
    return updated.rows[0];
  });

  return {
    settlement: serializeSettlement({ ...settlement, status: 'paid' }),
    payment,
    replay: false,
  };
}

export interface PaymentWebhookPayload {
  eventId: string;
  providerRef: string;
  status: 'succeeded' | 'failed';
  failureCode?: string;
}

/**
 * Payment provider callback. Idempotent by (provider, eventId); a duplicate
 * callback is acknowledged without changing state.
 */
export async function handlePaymentWebhook(
  payload: PaymentWebhookPayload,
  provider: string,
  requestId?: string,
): Promise<{ applied: boolean }> {
  return withTransaction(async (client) => {
    const inserted = await client.query(
      `INSERT INTO webhook_events (provider, event_id, event_type, payload)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`,
      [provider, payload.eventId, `payment.${payload.status}`, JSON.stringify(payload)],
    );
    if (!inserted.rows[0]) {
      return { applied: false };
    }

    const payment = await client.query<{ id: string; settlement_id: string; status: string }>(
      `SELECT id, settlement_id, status FROM payments
        WHERE provider = $1 AND provider_ref = $2 FOR UPDATE`,
      [provider, payload.providerRef],
    );
    const row = payment.rows[0];
    if (!row) {
      await client.query(
        `UPDATE webhook_events SET processed_at = now(), processing_error = 'payment not found'
          WHERE provider = $1 AND event_id = $2`,
        [provider, payload.eventId],
      );
      return { applied: false };
    }
    if (row.status === 'succeeded') {
      await client.query(
        `UPDATE webhook_events SET processed_at = now() WHERE provider = $1 AND event_id = $2`,
        [provider, payload.eventId],
      );
      return { applied: false };
    }

    if (payload.status === 'succeeded') {
      await client.query(
        `UPDATE payments SET status = 'succeeded' WHERE id = $1 AND status <> 'succeeded'`,
        [row.id],
      );
      await client.query(
        `UPDATE settlements SET status = 'paid', paid_at = now() WHERE id = $1 AND status <> 'paid'`,
        [row.settlement_id],
      );
      await client.query(
        `UPDATE claims SET status = 'settled', version = version + 1, updated_at = now()
          WHERE id = (SELECT claim_id FROM settlements WHERE id = $1) AND status <> 'settled'`,
        [row.settlement_id],
      );
    } else {
      await client.query(
        `UPDATE payments SET status = 'failed', failure_code = $2 WHERE id = $1`,
        [row.id, payload.failureCode ?? 'PROVIDER_DECLINED'],
      );
      await client.query(
        `UPDATE settlements SET status = 'failed' WHERE id = $1 AND status <> 'paid'`,
        [row.settlement_id],
      );
    }

    await client.query(
      `UPDATE webhook_events SET processed_at = now() WHERE provider = $1 AND event_id = $2`,
      [provider, payload.eventId],
    );
    await appendAudit(client, {
      action: `payment.webhook_${payload.status}`,
      resourceType: 'settlement',
      resourceId: row.settlement_id,
      requestId,
      metadata: { paymentId: row.id, provider, eventId: payload.eventId },
    });
    return { applied: true };
  });
}

export async function listSettlements(
  user: AuthUser,
  pagination: { page: number; pageSize: number },
  status?: string,
) {
  if (!user.roles.some((role) => ['finance_officer', 'admin', 'claims_officer'].includes(role))) {
    throw new AppError('FORBIDDEN', 'Role cannot access settlements');
  }
  const params: unknown[] = [];
  const clauses: string[] = [];
  if (status) {
    params.push(status);
    clauses.push(`s.status = $${params.length}`);
  }
  const where = clauses.length > 0 ? clauses.join(' AND ') : 'TRUE';
  const count = await getPool().query<{ count: string }>(
    `SELECT count(*) AS count FROM settlements s WHERE ${where}`,
    params,
  );
  params.push(pagination.pageSize);
  const limitParam = `$${params.length}`;
  params.push((pagination.page - 1) * pagination.pageSize);
  const offsetParam = `$${params.length}`;
  const rows = await getPool().query(
    `SELECT s.*, p.status AS payment_status, p.provider, p.provider_ref, p.failure_code
       FROM settlements s LEFT JOIN payments p ON p.settlement_id = s.id
      WHERE ${where}
      ORDER BY s.created_at DESC, s.id LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  );
  return {
    items: rows.rows.map((row) => ({
      ...serializeSettlement(row),
      paymentStatus: row.payment_status,
      provider: row.provider,
      providerRef: row.provider_ref,
      failureCode: row.failure_code,
    })),
    total: Number(count.rows[0]?.count ?? 0),
  };
}
