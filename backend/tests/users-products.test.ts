import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { getPool } from '../src/db/pool.js';
import { decryptSensitive } from '../src/lib/crypto.js';
import { BASE, app, bearer, login, resetDatabase, userId } from './helpers.js';

const productPayload = {
  code: 'CYBER_SHIELD',
  name: 'CyberShield Small Business',
  description: 'Synthetic cyber liability product for tests.',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2028-01-01',
  ruleConfig: {
    base_rate: '0.01',
    minimum_premium: '500.00',
    tax_rate: '0.05',
    underwriting_referral_threshold: '4000.00',
    exclusions: ['unencrypted_devices'],
    coverage_rates: [{ code: 'breach_response', rate: '0.012000' }],
  },
  coverages: [
    {
      code: 'breach_response',
      name: 'Breach response',
      limitAmount: '250000.00',
      deductible: '2500.00',
      rate: '0.012000',
      required: true,
    },
  ],
};

describe('user administration, profile encryption and product governance', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  it('updates the caller profile and encrypts sensitive fields at rest', async () => {
    const customer = await login('customer@insurecore.test');

    const response = await request(app)
      .patch(`${BASE}/users/me`)
      .set(bearer(customer.token))
      .send({
        fullName: 'Ava Thompson-Reid',
        phone: '+15550007777',
        nationalId: 'Synthetic-National-9911',
        bankAccount: 'GB33BUKB20201555555555',
      })
      .expect(200);

    expect(response.body.data.fullName).toBe('Ava Thompson-Reid');
    expect(JSON.stringify(response.body)).not.toContain('Synthetic-National-9911');
    expect(JSON.stringify(response.body)).not.toContain('GB33BUKB20201555555555');

    const stored = await getPool().query<{
      national_id_encrypted: string;
      bank_account_encrypted: string;
      phone: string;
    }>(
      `SELECT national_id_encrypted, bank_account_encrypted, phone
         FROM customer_profiles WHERE user_id = $1`,
      [customer.user.id],
    );
    const row = stored.rows[0]!;
    expect(row.phone).toBe('+15550007777');
    expect(row.national_id_encrypted).not.toContain('Synthetic-National-9911');
    expect(row.national_id_encrypted.startsWith('v1:')).toBe(true);
    expect(decryptSensitive(row.national_id_encrypted)).toBe('Synthetic-National-9911');
    expect(decryptSensitive(row.bank_account_encrypted)).toBe('GB33BUKB20201555555555');
  });

  it('enforces self-or-staff access to user records and staff-only listing', async () => {
    const ava = await login('customer@insurecore.test');
    const noah = await login('noah@insurecore.test');
    const agent = await login('agent@insurecore.test');
    const noahId = await userId('noah@insurecore.test');

    await request(app).get(`${BASE}/users/${noahId}`).set(bearer(ava.token)).expect(403);
    await request(app).get(`${BASE}/users/${noahId}`).set(bearer(noah.token)).expect(200);
    await request(app).get(`${BASE}/users/${noahId}`).set(bearer(agent.token)).expect(200);
    await request(app).get(`${BASE}/users`).set(bearer(noah.token)).expect(403);

    const list = await request(app)
      .get(`${BASE}/users?role=policyholder&pageSize=10`)
      .set(bearer(agent.token))
      .expect(200);
    expect(list.body.meta.total).toBeGreaterThanOrEqual(2);
    expect(
      list.body.data.every((user: { roles: string[] }) => user.roles.includes('policyholder')),
    ).toBe(true);
  });

  it('grants and revokes roles, with new tokens carrying the change', async () => {
    const admin = await login('admin@insurecore.test');
    const noahId = await userId('noah@insurecore.test');
    const before = await login('noah@insurecore.test');

    await request(app)
      .post(`${BASE}/products`)
      .set(bearer(before.token))
      .send(productPayload)
      .expect(403);

    const granted = await request(app)
      .post(`${BASE}/users/${noahId}/roles`)
      .set(bearer(admin.token))
      .send({ role: 'underwriter' })
      .expect(200);
    expect(granted.body.data.roles).toContain('underwriter');

    const elevated = await login('noah@insurecore.test');
    expect(elevated.user.roles).toContain('underwriter');

    const created = await request(app)
      .post(`${BASE}/products`)
      .set(bearer(elevated.token))
      .send(productPayload)
      .expect(201);
    expect(created.body.data.code).toBe('CYBER_SHIELD');
    expect(created.body.data.versions).toHaveLength(1);

    const revoked = await request(app)
      .delete(`${BASE}/users/${noahId}/roles/underwriter`)
      .set(bearer(admin.token))
      .expect(200);
    expect(revoked.body.data.roles).not.toContain('underwriter');

    const demoted = await login('noah@insurecore.test');
    await request(app)
      .post(`${BASE}/products`)
      .set(bearer(demoted.token))
      .send({ ...productPayload, code: 'SECOND_CYBER' })
      .expect(403);
  });

  it('prevents administrators from removing their own roles', async () => {
    const admin = await login('admin@insurecore.test');
    await request(app)
      .delete(`${BASE}/users/${admin.user.id}/roles/admin`)
      .set(bearer(admin.token))
      .expect(403);
  });

  it('validates product payloads and adds a new version', async () => {
    const underwriter = await login('underwriter@insurecore.test');

    const invalid = await request(app)
      .post(`${BASE}/products`)
      .set(bearer(underwriter.token))
      .send({ ...productPayload, code: 'lowercase_code' })
      .expect(400);
    expect(invalid.body.error.code).toBe('BAD_REQUEST');

    const product = await request(app)
      .get(`${BASE}/products`)
      .set(bearer(underwriter.token))
      .expect(200)
      .then((response) =>
        response.body.data.find((item: { code: string }) => item.code === 'HOME_SHIELD'),
      );

    const version = await request(app)
      .post(`${BASE}/products/${product.id}/versions`)
      .set(bearer(underwriter.token))
      .send({
        effectiveFrom: '2029-01-02',
        effectiveTo: '2030-01-01',
        ruleConfig: {
          ...productPayload.ruleConfig,
          coverage_rates: [{ code: 'fire', rate: '0.007000' }],
        },
        coverages: [
          {
            code: 'fire',
            name: 'Fire and smoke',
            limitAmount: '160000.00',
            deductible: '1000.00',
            rate: '0.007000',
            required: true,
          },
        ],
      })
      .expect(201);
    expect(version.body.data.versions.length).toBeGreaterThanOrEqual(2);

    const audit = await request(app)
      .get(`${BASE}/audit?action=product.created`)
      .set(bearer((await login('admin@insurecore.test')).token))
      .expect(200);
    expect(audit.body.meta.total).toBeGreaterThanOrEqual(1);
  });

  it('enforces analytics RBAC and reports an unavailable reporting service safely', async () => {
    const customer = await login('customer@insurecore.test');
    const underwriter = await login('underwriter@insurecore.test');

    await request(app)
      .get(`${BASE}/analytics/portfolio`)
      .set(bearer(customer.token))
      .expect(403);

    const unavailable = await request(app)
      .get(`${BASE}/analytics/portfolio`)
      .set(bearer(underwriter.token))
      .expect(503);
    expect(unavailable.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(unavailable.body)).not.toContain('127.0.0.1');
  });
});
