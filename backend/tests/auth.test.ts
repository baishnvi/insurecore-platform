import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, app, bearer, claimByNumber, login, resetDatabase } from './helpers.js';

describe('authentication, sessions and RBAC', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  it('logs in with a valid synthetic identity and returns the user without secrets', async () => {
    const response = await request(app)
      .post(`${BASE}/auth/login`)
      .send({ email: 'customer@insurecore.test', password: 'InsureCore!2026' })
      .expect(200);

    expect(response.body.data.accessToken).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(response.body.data.user).toMatchObject({
      email: 'customer@insurecore.test',
      fullName: 'Ava Thompson',
    });
    expect(response.body.data.user.roles).toContain('policyholder');
    expect(JSON.stringify(response.body)).not.toContain('password');
    expect(JSON.stringify(response.body)).not.toContain('hash');
    const cookies = (response.headers['set-cookie'] ?? []) as unknown as string[];
    expect(cookies[0]).toContain('insurecore_refresh=');
    expect(cookies[0]).toContain('HttpOnly');
  });

  it('rejects a wrong password with a safe envelope', async () => {
    const response = await request(app)
      .post(`${BASE}/auth/login`)
      .send({ email: 'customer@insurecore.test', password: 'not-the-password' })
      .expect(401);

    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(JSON.stringify(response.body)).not.toContain('not-the-password');
  });

  it('rejects unauthenticated access to protected resources', async () => {
    await request(app).get(`${BASE}/claims`).expect(401);
    await request(app).get(`${BASE}/quotes`).expect(401);
  });

  it('rejects malformed registration payloads with field-level details', async () => {
    const response = await request(app)
      .post(`${BASE}/auth/register`)
      .send({ email: 'not-an-email', password: 'weak', fullName: 'A' })
      .expect(422);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(response.body.error.details)).toBe(true);
    expect(response.body.error.details.length).toBeGreaterThan(0);
  });

  it('registers a new policyholder and issues a usable access token', async () => {
    const email = `new-${Date.now()}@example.test`;
    const response = await request(app)
      .post(`${BASE}/auth/register`)
      .send({
        email,
        password: 'Correct-Horse-42!',
        fullName: 'New Customer',
        phone: '+15550009999',
      })
      .expect(201);

    expect(response.body.data.user.roles).toEqual(['policyholder']);
    const me = await request(app)
      .get(`${BASE}/auth/me`)
      .set(bearer(response.body.data.accessToken))
      .expect(200);
    expect(me.body.data.email).toBe(email);
  });

  it('rotates refresh tokens and rejects replay of a rotated token', async () => {
    const session = await login('customer@insurecore.test');

    const rotated = await request(app)
      .post(`${BASE}/auth/refresh`)
      .set('Cookie', session.cookie)
      .expect(200);
    const nextCookie = ((rotated.headers['set-cookie'] ?? []) as unknown as string[])[0]!.split(
      ';',
    )[0]!;
    expect(nextCookie).not.toBe(session.cookie);

    // Reusing the old token is treated as theft and revokes the family.
    await request(app).post(`${BASE}/auth/refresh`).set('Cookie', session.cookie).expect(401);

    await request(app)
      .get(`${BASE}/auth/me`)
      .set(bearer(rotated.body.data.accessToken))
      .expect(200);
    await request(app).post(`${BASE}/auth/refresh`).set('Cookie', nextCookie).expect(401);
  });

  it('revokes the refresh session on logout', async () => {
    const session = await login('agent@insurecore.test');

    await request(app).post(`${BASE}/auth/logout`).set('Cookie', session.cookie).expect(200);
    await request(app).post(`${BASE}/auth/refresh`).set('Cookie', session.cookie).expect(401);
  });

  it('enforces role-based authorization on staff endpoints', async () => {
    const customer = await login('customer@insurecore.test');

    const audit = await request(app).get(`${BASE}/audit`).set(bearer(customer.token)).expect(403);
    expect(audit.body.error.code).toBe('FORBIDDEN');

    await request(app)
      .post(`${BASE}/products`)
      .set(bearer(customer.token))
      .send({
        code: 'RBAC_PRODUCT',
        name: 'RBAC check product',
        effectiveFrom: '2026-01-01',
        effectiveTo: '2027-01-01',
        ruleConfig: { base_rate: '0.01' },
        coverages: [
          {
            code: 'fire',
            name: 'Fire',
            limitAmount: '1000.00',
            rate: '0.010000',
          },
        ],
      })
      .expect(403);

    const finance = await login('finance@insurecore.test');
    const review = await claimByNumber('CLM-2026-1002');
    await request(app)
      .post(`${BASE}/claims/${review.id}/decisions`)
      .set(bearer(finance.token))
      .send({ decision: 'approved', reasonCodes: ['X'] })
      .expect(403);
  });

  it('applies record-level authorization across policyholders', async () => {
    const ava = await login('customer@insurecore.test');
    const noah = await login('noah@insurecore.test');
    const noahsClaim = await claimByNumber('CLM-2026-1002');
    const avasClaim = await claimByNumber('CLM-2026-1003');

    const forbidden = await request(app)
      .get(`${BASE}/claims/${noahsClaim.id}`)
      .set(bearer(ava.token))
      .expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    await request(app).get(`${BASE}/claims/${avasClaim.id}`).set(bearer(ava.token)).expect(200);
    await request(app).get(`${BASE}/claims/${noahsClaim.id}`).set(bearer(noah.token)).expect(200);
  });

  it('filters the claim list to the policyholder own claims only', async () => {
    const ava = await login('customer@insurecore.test');
    const response = await request(app)
      .get(`${BASE}/claims`)
      .set(bearer(ava.token))
      .expect(200);

    expect(response.body.meta.total).toBe(3);
    expect(
      response.body.data.every((claim: { claimantId: string }) => claim.claimantId === ava.user.id),
    ).toBe(true);
  });
});
