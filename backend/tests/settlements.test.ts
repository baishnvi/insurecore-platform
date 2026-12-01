import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { getPool } from '../src/db/pool.js';
import { signWebhook } from '../src/integrations/webhooks.js';
import {
  BASE,
  app,
  bearer,
  claimByNumber,
  countRows,
  isoDay,
  login,
  policyByNumber,
  resetDatabase,
  type Session,
} from './helpers.js';

interface ApprovedClaim {
  id: string;
  approvedAmount: string;
}

async function createApprovedClaim(
  customer: Session,
  officer: Session,
  input: { incidentAt: string; claimedAmount: string; description: string },
): Promise<ApprovedClaim> {
  const policy = await policyByNumber('P-2026-AUTO-1001');
  const created = await request(app)
    .post(`${BASE}/claims`)
    .set(bearer(customer.token))
    .send({
      policyId: policy.id,
      incidentAt: input.incidentAt,
      claimType: 'collision',
      claimedAmount: input.claimedAmount,
      description: input.description,
    })
    .expect(201);

  await request(app)
    .post(`${BASE}/claims/${created.body.data.id}/assign`)
    .set(bearer(officer.token))
    .send({})
    .expect(200);

  const decided = await request(app)
    .post(`${BASE}/claims/${created.body.data.id}/decisions`)
    .set(bearer(officer.token))
    .send({ decision: 'approved', reasonCodes: ['COVERED_COLLISION', 'DEDUCTIBLE_APPLIED'] })
    .expect(200);

  return { id: decided.body.data.id, approvedAmount: decided.body.data.approvedAmount };
}

describe('settlements, payouts, idempotency and webhooks', () => {
  let customer: Session;
  let officer: Session;
  let finance: Session;
  let firstClaim: ApprovedClaim;

  beforeAll(async () => {
    await resetDatabase();
    customer = await login('customer@insurecore.test');
    officer = await login('claims@insurecore.test');
    finance = await login('finance@insurecore.test');
    firstClaim = await createApprovedClaim(customer, officer, {
      incidentAt: isoDay(-4),
      claimedAmount: '1200.00',
      description: 'Low-speed collision damaging the front bumper and grille.',
    });
  });

  it('only allows finance to create or list settlements', async () => {
    await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements`)
      .set(bearer(customer.token))
      .set('Idempotency-Key', 'rbac-customer')
      .send({})
      .expect(403);

    await request(app)
      .get(`${BASE}/settlements`)
      .set(bearer(customer.token))
      .expect(403);

    await request(app).get(`${BASE}/settlements`).set(bearer(finance.token)).expect(200);
  });

  it('rejects a settlement amount that differs from the approved amount', async () => {
    const response = await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', `wrong-amount-${Date.now()}`)
      .send({ amount: '100.00' })
      .expect(409);
    expect(response.body.error.code).toBe('SETTLEMENT_NOT_ALLOWED');
  });

  it('creates one settlement per approved claim and replays the same key', async () => {
    const key = `settlement-${Date.now()}`;
    const first = await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', key)
      .send({})
      .expect(201);

    expect(first.body.data.settlement.amount).toBe(firstClaim.approvedAmount);
    expect(first.body.data.settlement.status).toBe('pending');

    const replay = await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', key)
      .send({})
      .expect(200);
    expect(replay.headers['x-idempotent-replay']).toBe('true');
    expect(replay.body.data.settlement.id).toBe(first.body.data.settlement.id);

    const second = await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', `different-${Date.now()}`)
      .send({})
      .expect(409);
    expect(second.body.error.code).toBe('CLAIM_ALREADY_SETTLED');

    expect(
      await countRows('SELECT count(*) FROM settlements WHERE claim_id = $1', [firstClaim.id]),
    ).toBe(1);
  });

  it('pays a settlement once, records the exact amount and replays safely', async () => {
    const settlement = await getPool().query<{ id: string; amount: string }>(
      'SELECT id, amount FROM settlements WHERE claim_id = $1',
      [firstClaim.id],
    );
    const settlementId = settlement.rows[0]!.id;
    const key = `payout-${Date.now()}`;

    const first = await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements/${settlementId}/pay`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', key)
      .expect(201);

    expect(first.body.data.settlement.status).toBe('paid');
    expect(first.body.data.payment.status).toBe('succeeded');
    expect(first.body.data.payment.amount).toBe(firstClaim.approvedAmount);
    expect(first.body.data.payment.provider_ref).toMatch(/^pay_/);

    const replay = await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements/${settlementId}/pay`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', key)
      .expect(200);
    expect(replay.headers['x-idempotent-replay']).toBe('true');
    expect(replay.body.data.payment.id).toBe(first.body.data.payment.id);

    const claim = await claimByNumber('CLM-2026-1002');
    expect(claim).toBeDefined();
    expect(
      await countRows(
        `SELECT count(*) FROM payments WHERE settlement_id = $1 AND status = 'succeeded'`,
        [settlementId],
      ),
    ).toBe(1);
    expect(
      await countRows(`SELECT count(*) FROM claims WHERE id = $1 AND status = 'settled'`, [
        firstClaim.id,
      ]),
    ).toBe(1);
    void claim;
  });

  it('converges concurrent payouts on exactly one successful payment', async () => {
    const claim = await createApprovedClaim(customer, officer, {
      incidentAt: isoDay(-5),
      claimedAmount: '2000.00',
      description: 'Rear-end collision with tailgate and sensor damage.',
    });
    const settlement = await request(app)
      .post(`${BASE}/claims/${claim.id}/settlements`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', `concurrent-settlement-${Date.now()}`)
      .send({})
      .expect(201);
    const settlementId = settlement.body.data.settlement.id as string;
    const key = `concurrent-pay-${Date.now()}`;

    const responses = await Promise.all(
      [0, 1, 2].map(() =>
        request(app)
          .post(`${BASE}/claims/${claim.id}/settlements/${settlementId}/pay`)
          .set(bearer(finance.token))
          .set('Idempotency-Key', key)
          .send({}),
      ),
    );

    expect(responses.every((response) => [200, 201].includes(response.status))).toBe(true);
    const paymentIds = new Set(
      responses.map((response) => response.body.data.payment.id as string),
    );
    expect(paymentIds.size).toBe(1);
    expect(
      await countRows('SELECT count(*) FROM payments WHERE settlement_id = $1', [settlementId]),
    ).toBe(1);
    expect(
      await countRows(
        `SELECT count(*) FROM payments WHERE settlement_id = $1 AND status = 'succeeded'`,
        [settlementId],
      ),
    ).toBe(1);
  });

  it('rejects payment without the finance role', async () => {
    const settlement = await getPool().query<{ id: string }>(
      'SELECT id FROM settlements WHERE claim_id = $1',
      [firstClaim.id],
    );
    await request(app)
      .post(`${BASE}/claims/${firstClaim.id}/settlements/${settlement.rows[0]!.id}/pay`)
      .set(bearer(officer.token))
      .set('Idempotency-Key', `forbidden-${Date.now()}`)
      .expect(403);
  });

  it('applies a signed payment webhook once and rejects forged callbacks', async () => {
    const claim = await createApprovedClaim(customer, officer, {
      incidentAt: isoDay(-7),
      claimedAmount: '900.00',
      description: 'Wing mirror and door panel damage from a passing vehicle.',
    });
    const created = await request(app)
      .post(`${BASE}/claims/${claim.id}/settlements`)
      .set(bearer(finance.token))
      .set('Idempotency-Key', `webhook-settlement-${Date.now()}`)
      .send({})
      .expect(201);
    const settlementId = created.body.data.settlement.id as string;
    const providerRef = `pay_webhook_${randomUUID().slice(0, 8)}`;

    await getPool().query(
      `INSERT INTO payments
        (id, settlement_id, provider, provider_ref, amount, currency, status, idempotency_key)
       VALUES ($1,$2,'sandbox',$3,$4,'USD','pending',$5)`,
      [
        randomUUID(),
        settlementId,
        providerRef,
        created.body.data.settlement.amount,
        `webhook-payment-${Date.now()}`,
      ],
    );

    const body = JSON.stringify({
      eventId: `evt-${randomUUID()}`,
      providerRef,
      status: 'succeeded',
    });

    await request(app)
      .post(`${BASE}/webhooks/payments`)
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', signWebhook(body, env.PAYMENT_WEBHOOK_SECRET))
      .send(body)
      .expect(200)
      .expect((response) => expect(response.body.data.applied).toBe(true));

    const replay = await request(app)
      .post(`${BASE}/webhooks/payments`)
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', signWebhook(body, env.PAYMENT_WEBHOOK_SECRET))
      .send(body)
      .expect(200);
    expect(replay.body.data.applied).toBe(false);

    expect(
      await countRows(`SELECT count(*) FROM claims WHERE id = $1 AND status = 'settled'`, [
        claim.id,
      ]),
    ).toBe(1);

    const forged = await request(app)
      .post(`${BASE}/webhooks/payments`)
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(401);
    expect(forged.body.error.code).toBe('UNAUTHENTICATED');

    await request(app)
      .post(`${BASE}/webhooks/payments`)
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', signWebhook('{broken', env.PAYMENT_WEBHOOK_SECRET))
      .send('{broken')
      .expect(400);

    await request(app)
      .post(`${BASE}/webhooks/payments`)
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', signWebhook(body, 'wrong-secret', 1))
      .send(body)
      .expect(401);
  });
});
