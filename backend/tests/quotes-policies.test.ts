import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  app,
  bearer,
  countRows,
  isoDay,
  login,
  policyByNumber,
  productByCode,
  resetDatabase,
} from './helpers.js';

function quotePayload(
  productId: string,
  coverages: Array<{ code: string; limit?: string; deductible?: string }>,
  risk: Record<string, string | number | boolean> = {
    age: 41,
    region: 'urban',
    usage: 'private',
    propertyAge: 22,
  },
) {
  return {
    productId,
    effectiveFrom: isoDay(1),
    effectiveTo: isoDay(366),
    risk,
    coverages,
  };
}

describe('quotes, underwriting and policy lifecycle', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  it('lists the product catalogue with coverages from the active version', async () => {
    const session = await login('customer@insurecore.test');
    const response = await request(app)
      .get(`${BASE}/products`)
      .set(bearer(session.token))
      .expect(200);

    expect(response.body.data).toHaveLength(3);
    const summary = response.body.data.find(
      (product: { code: string }) => product.code === 'HOME_SHIELD',
    );
    const home = await request(app)
      .get(`${BASE}/products/${summary.id}`)
      .set(bearer(session.token))
      .expect(200);
    expect(
      home.body.data.versions[0].coverages.map((coverage: { code: string }) => coverage.code),
    ).toEqual(expect.arrayContaining(['fire', 'flood', 'burglary']));
  });

  it('creates a priced quote using Decimal money and the product rule snapshot', async () => {
    const customer = await login('customer@insurecore.test');
    const home = await productByCode('HOME_SHIELD');
    const response = await request(app)
      .post(`${BASE}/quotes`)
      .set(bearer(customer.token))
      .send(quotePayload(home.productId, home.coverages.map((c) => ({ code: c.code }))))
      .expect(201);

    const quote = response.body.data;
    expect(quote.status).toBe('quoted');
    expect(quote.premiumTotal).toMatch(/^\d+\.\d{2}$/);
    expect(Number(quote.premiumTotal)).toBeGreaterThan(0);
    expect(quote.pricingBreakdown.length).toBeGreaterThan(0);
    expect(quote.productCode).toBe('HOME_SHIELD');
  });

  it('rejects invalid quote dates and unknown coverages', async () => {
    const customer = await login('customer@insurecore.test');
    const home = await productByCode('HOME_SHIELD');

    const past = await request(app)
      .post(`${BASE}/quotes`)
      .set(bearer(customer.token))
      .send({
        ...quotePayload(home.productId, [{ code: 'fire' }]),
        effectiveFrom: isoDay(-30),
        effectiveTo: isoDay(-1),
      })
      .expect(400);
    expect(past.body.error.code).toBe('BAD_REQUEST');

    const badCoverage = await request(app)
      .post(`${BASE}/quotes`)
      .set(bearer(customer.token))
      .send(quotePayload(home.productId, [{ code: 'not_a_coverage' }]))
      .expect(400);
    expect(badCoverage.body.error.code).toBe('BAD_REQUEST');
  });

  it('routes a high premium to underwriting, blocks acceptance, then allows it after approval', async () => {
    const customer = await login('customer@insurecore.test');
    const underwriter = await login('underwriter@insurecore.test');
    const auto = await productByCode('AUTO_GUARD');

    const created = await request(app)
      .post(`${BASE}/quotes`)
      .set(bearer(customer.token))
      .send(
        quotePayload(
          auto.productId,
          auto.coverages.map((coverage) => ({ code: coverage.code })),
          { age: 29, region: 'urban', usage: 'private' },
        ),
      )
      .expect(201);

    expect(created.body.data.status).toBe('referred');
    expect(created.body.data.decisionReasons).toContain('UNDERWRITING_REFERRAL_REQUIRED');

    await request(app)
      .post(`${BASE}/quotes/${created.body.data.id}/accept`)
      .set(bearer(customer.token))
      .expect(409);

    const decision = await request(app)
      .post(`${BASE}/quotes/${created.body.data.id}/underwriting`)
      .set(bearer(underwriter.token))
      .send({ decision: 'approve', reasonCodes: ['MANUAL_REVIEW_COMPLETE'] });
    expect(decision.status).toBe(200);
    expect(decision.body.data.status).toBe('quoted');

    const accepted = await request(app)
      .post(`${BASE}/quotes/${created.body.data.id}/accept`)
      .set(bearer(customer.token))
      .expect(201);
    expect(accepted.body.data.policyNumber).toMatch(/^P-/);
    expect(accepted.body.data.status).toBe('active');
  });

  it('issues a policy exactly once and replays acceptance safely', async () => {
    const customer = await login('customer@insurecore.test');
    const home = await productByCode('HOME_SHIELD');

    const created = await request(app)
      .post(`${BASE}/quotes`)
      .set(bearer(customer.token))
      .send(quotePayload(home.productId, home.coverages.map((c) => ({ code: c.code }))))
      .expect(201);

    const first = await request(app)
      .post(`${BASE}/quotes/${created.body.data.id}/accept`)
      .set(bearer(customer.token))
      .expect(201);
    const second = await request(app)
      .post(`${BASE}/quotes/${created.body.data.id}/accept`)
      .set(bearer(customer.token))
      .expect(200);

    expect(second.headers['x-idempotent-replay']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);
    expect(
      await countRows('SELECT count(*) FROM policies WHERE quote_id = $1', [created.body.data.id]),
    ).toBe(1);
  });

  it('does not let another policyholder accept or read the quote', async () => {
    const ava = await login('customer@insurecore.test');
    const noah = await login('noah@insurecore.test');
    const home = await productByCode('HOME_SHIELD');

    const created = await request(app)
      .post(`${BASE}/quotes`)
      .set(bearer(ava.token))
      .send(quotePayload(home.productId, home.coverages.map((c) => ({ code: c.code }))))
      .expect(201);

    await request(app)
      .get(`${BASE}/quotes/${created.body.data.id}`)
      .set(bearer(noah.token))
      .expect(403);
    await request(app)
      .post(`${BASE}/quotes/${created.body.data.id}/accept`)
      .set(bearer(noah.token))
      .expect(403);
  });

  it('applies a coverage endorsement once per idempotency key and versions the policy', async () => {
    const agent = await login('agent@insurecore.test');
    const policy = await policyByNumber('P-2026-AUTO-1001');
    const key = `endorse-${Date.now()}`;

    const first = await request(app)
      .post(`${BASE}/policies/${policy.id}/endorsements`)
      .set(bearer(agent.token))
      .set('Idempotency-Key', key)
      .send({
        type: 'coverage_change',
        effectiveDate: isoDay(0),
        details: { coverageCode: 'theft', newLimit: '20000.00' },
      })
      .expect(201);

    const replay = await request(app)
      .post(`${BASE}/policies/${policy.id}/endorsements`)
      .set(bearer(agent.token))
      .set('Idempotency-Key', key)
      .send({
        type: 'coverage_change',
        effectiveDate: isoDay(0),
        details: { coverageCode: 'theft', newLimit: '20000.00' },
      })
      .expect(200);

    expect(replay.headers['x-idempotent-replay']).toBe('true');
    expect(replay.body.data.endorsement.id).toBe(first.body.data.endorsement.id);
    expect(first.body.data.policy.currentVersion).toBe(2);
    expect(
      await countRows('SELECT count(*) FROM endorsements WHERE policy_id = $1', [policy.id]),
    ).toBe(1);
  });

  it('rejects an endorsement that exceeds the product coverage limit', async () => {
    const agent = await login('agent@insurecore.test');
    const policy = await policyByNumber('P-2026-AUTO-1001');

    const response = await request(app)
      .post(`${BASE}/policies/${policy.id}/endorsements`)
      .set(bearer(agent.token))
      .set('Idempotency-Key', `too-high-${Date.now()}`)
      .send({
        type: 'coverage_change',
        effectiveDate: isoDay(0),
        details: { coverageCode: 'theft', newLimit: '999999.00' },
      })
      .expect(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it('requires an Idempotency-Key for endorsements and renewals', async () => {
    const agent = await login('agent@insurecore.test');
    const policy = await policyByNumber('P-2026-AUTO-1001');

    const endorsement = await request(app)
      .post(`${BASE}/policies/${policy.id}/endorsements`)
      .set(bearer(agent.token))
      .send({ type: 'address_change', effectiveDate: isoDay(0), details: { address: 'X' } })
      .expect(400);
    expect(endorsement.body.error.code).toBe('IDEMPOTENCY_REQUIRED');

    const renewal = await request(app)
      .post(`${BASE}/policies/${policy.id}/renewals`)
      .set(bearer(agent.token))
      .send({})
      .expect(400);
    expect(renewal.body.error.code).toBe('IDEMPOTENCY_REQUIRED');
  });

  it('renews an expiring policy exactly once and links the new policy', async () => {
    const customer = await login('customer@insurecore.test');
    const policy = await policyByNumber('P-2026-TRIP-3001');
    const key = `renew-${Date.now()}`;

    const first = await request(app)
      .post(`${BASE}/policies/${policy.id}/renewals`)
      .set(bearer(customer.token))
      .set('Idempotency-Key', key)
      .send({})
      .expect(201);
    const second = await request(app)
      .post(`${BASE}/policies/${policy.id}/renewals`)
      .set(bearer(customer.token))
      .set('Idempotency-Key', key)
      .send({})
      .expect(200);

    expect(second.headers['x-idempotent-replay']).toBe('true');
    expect(second.body.data.policy.id).toBe(first.body.data.policy.id);
    expect(first.body.data.policy.policyNumber).not.toBe('P-2026-TRIP-3001');
    expect(
      await countRows('SELECT count(*) FROM renewals WHERE policy_id = $1', [policy.id]),
    ).toBe(1);
  });

  it('paginates and filters quote listings', async () => {
    const underwriter = await login('underwriter@insurecore.test');
    const response = await request(app)
      .get(`${BASE}/quotes?status=quoted&pageSize=2`)
      .set(bearer(underwriter.token))
      .expect(200);

    expect(response.body.meta.page).toBe(1);
    expect(response.body.meta.pageSize).toBe(2);
    expect(response.body.data.length).toBeLessThanOrEqual(2);
    expect(
      response.body.data.every((quote: { status: string }) => quote.status === 'quoted'),
    ).toBe(true);
  });
});
