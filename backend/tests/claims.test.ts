import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  app,
  bearer,
  claimByNumber,
  isoDay,
  login,
  policyByNumber,
  resetDatabase,
} from './helpers.js';

describe('claims intake, eligibility, decisions and appeals', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  it('submits a claim on an active policy and requests missing evidence', async () => {
    const customer = await login('customer@insurecore.test');
    const policy = await policyByNumber('P-2026-AUTO-1001');

    const response = await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(customer.token))
      .send({
        policyId: policy.id,
        incidentAt: isoDay(-1),
        claimType: 'collision',
        claimedAmount: '1200.00',
        description: 'Parking-lot scrape along the rear passenger door.',
      })
      .expect(201);

    expect(response.body.data.status).toBe('information_requested');
    expect(response.body.data.claimNumber).toMatch(/^CLM-/);
    expect(response.body.data.claimedAmount).toBe('1200.00');
    expect(response.body.data.claimantId).toBe(customer.user.id);
    expect(response.body.data.events.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects a duplicate claim for the same incident and amount', async () => {
    const customer = await login('customer@insurecore.test');
    const policy = await policyByNumber('P-2026-AUTO-1001');
    const payload = {
      policyId: policy.id,
      incidentAt: isoDay(-3),
      claimType: 'collision',
      claimedAmount: '1500.00',
      description: 'Single-vehicle kerb impact damaging the front bumper.',
    };

    await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(customer.token))
      .send(payload)
      .expect(201);
    const duplicate = await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(customer.token))
      .send(payload)
      .expect(409);

    expect(duplicate.body.error.code).toBe('DUPLICATE_CLAIM');
    expect(duplicate.body.error.details.existingClaimNumber).toMatch(/^CLM-/);
  });

  it('rejects incidents outside the effective period and outside coverage', async () => {
    const customer = await login('customer@insurecore.test');
    const policy = await policyByNumber('P-2026-AUTO-1001');

    const outside = await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(customer.token))
      .send({
        policyId: policy.id,
        incidentAt: isoDay(-200),
        claimType: 'collision',
        claimedAmount: '500.00',
        description: 'Old incident that predates the policy period.',
      })
      .expect(422);
    expect(outside.body.error.code).toBe('CLAIM_NOT_ELIGIBLE');

    const uncovered = await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(customer.token))
      .send({
        policyId: policy.id,
        incidentAt: isoDay(-1),
        claimType: 'medical',
        claimedAmount: '500.00',
        description: 'Medical treatment is not covered by the motor product.',
      })
      .expect(422);
    expect(uncovered.body.error.code).toBe('CLAIM_NOT_ELIGIBLE');
  });

  it('rejects claims above the coverage limit and claims on another customer policy', async () => {
    const ava = await login('customer@insurecore.test');
    const auto = await policyByNumber('P-2026-AUTO-1001');
    const home = await policyByNumber('P-2026-HOME-2001');

    const overLimit = await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(ava.token))
      .send({
        policyId: auto.id,
        incidentAt: isoDay(-1),
        claimType: 'collision',
        claimedAmount: '60000.00',
        description: 'Amount deliberately above the collision coverage limit.',
      })
      .expect(422);
    expect(overLimit.body.error.code).toBe('CLAIM_NOT_ELIGIBLE');

    await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(ava.token))
      .send({
        policyId: home.id,
        incidentAt: isoDay(-1),
        claimType: 'fire',
        claimedAmount: '1000.00',
        description: 'Attempting to claim on another policyholder policy.',
      })
      .expect(403);
  });

  it('validates claim payloads on the server', async () => {
    const customer = await login('customer@insurecore.test');
    const response = await request(app)
      .post(`${BASE}/claims`)
      .set(bearer(customer.token))
      .send({
        policyId: 'not-a-uuid',
        incidentAt: 'tomorrow',
        claimType: 'x',
        claimedAmount: '-10',
        description: 'short',
      })
      .expect(422);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.length).toBeGreaterThanOrEqual(4);
  });

  it('requires a reason code when rejecting a claim', async () => {
    const officer = await login('claims@insurecore.test');
    const response = await request(app)
      .post(`${BASE}/claims/${(await claimByNumber('CLM-2026-1002')).id}/decisions`)
      .set(bearer(officer.token))
      .send({ decision: 'rejected', reasonCodes: [] })
      .expect(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it('decides a reviewed claim once, applying the policy deductible', async () => {
    const officer = await login('claims@insurecore.test');
    const claim = await claimByNumber('CLM-2026-1002');
    expect(claim.status).toBe('under_review');

    const invalid = await request(app)
      .post(`${BASE}/claims/${claim.id}/decisions`)
      .set(bearer(officer.token))
      .send({ decision: 'partially_approved', approvedAmount: '20000.00', reasonCodes: [] })
      .expect(400);
    expect(invalid.body.error.code).toBe('BAD_REQUEST');

    const approved = await request(app)
      .post(`${BASE}/claims/${claim.id}/decisions`)
      .set(bearer(officer.token))
      .send({
        decision: 'approved',
        reasonCodes: ['COVERED_FIRE', 'DEDUCTIBLE_APPLIED'],
        notes: 'Fire report verified.',
      })
      .expect(200);

    expect(approved.body.data.status).toBe('approved');
    expect(approved.body.data.approvedAmount).toBe('17000.00');
    expect(approved.body.data.decisions[0]).toMatchObject({
      decision: 'approved',
      approvedAmount: '17000.00',
      deductibleApplied: '1000.00',
    });

    const second = await request(app)
      .post(`${BASE}/claims/${claim.id}/decisions`)
      .set(bearer(officer.token))
      .send({ decision: 'approved', reasonCodes: ['AGAIN'] })
      .expect(409);
    expect(second.body.error.code).toBe('CLAIM_NOT_REVIEWABLE');
  });

  it('records a claimant appeal and enforces separation of duties', async () => {
    const noah = await login('noah@insurecore.test');
    const officer = await login('claims@insurecore.test');
    const admin = await login('admin@insurecore.test');
    const claim = await claimByNumber('CLM-2026-1004');
    expect(claim.status).toBe('rejected');

    const appeal = await request(app)
      .post(`${BASE}/claims/${claim.id}/appeals`)
      .set(bearer(noah.token))
      .send({ grounds: 'The filming was personal and not commercial activity.' })
      .expect(201);
    expect(appeal.body.data.status).toBe('appealed');

    await request(app)
      .post(`${BASE}/appeals/${appeal.body.data.appeals[0].id}/decision`)
      .set(bearer(officer.token))
      .send({ outcome: 'overturned', notes: 'Attempt by original decider' })
      .expect(403);

    const decided = await request(app)
      .post(`${BASE}/appeals/${appeal.body.data.appeals[0].id}/decision`)
      .set(bearer(admin.token))
      .send({ outcome: 'overturned', notes: 'Independent review found personal use.' })
      .expect(200);
    expect(decided.body.data.status).toBe('under_review');

    const again = await request(app)
      .post(`${BASE}/appeals/${appeal.body.data.appeals[0].id}/decision`)
      .set(bearer(admin.token))
      .send({ outcome: 'upheld' })
      .expect(403);
    expect(again.body.error.code).toBe('APPEAL_NOT_ALLOWED');
  });

  it('supports assignment filters and claims-officer-only assignment', async () => {
    const officer = await login('claims@insurecore.test');
    const customer = await login('customer@insurecore.test');
    const claim = await claimByNumber('CLM-2026-1003');

    const assigned = await request(app)
      .post(`${BASE}/claims/${claim.id}/assign`)
      .set(bearer(officer.token))
      .send({})
      .expect(200);
    expect(assigned.body.data.status).toBe('under_review');
    expect(assigned.body.data.assignedTo).toBe(officer.user.id);

    const mine = await request(app)
      .get(`${BASE}/claims?assignedToMe=true`)
      .set(bearer(officer.token))
      .expect(200);
    expect(mine.body.data.length).toBeGreaterThan(0);
    expect(
      mine.body.data.every(
        (item: { assignedTo: string }) => item.assignedTo === officer.user.id,
      ),
    ).toBe(true);

    await request(app)
      .post(`${BASE}/claims/${claim.id}/assign`)
      .set(bearer(customer.token))
      .send({})
      .expect(403);
  });
});
