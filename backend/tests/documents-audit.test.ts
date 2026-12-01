import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { getPool } from '../src/db/pool.js';
import { BASE, app, bearer, claimByNumber, login, resetDatabase } from './helpers.js';

describe('evidence documents and audit integrity', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  it('accepts evidence, scans it, and moves the claim to review', async () => {
    const customer = await login('customer@insurecore.test');
    const claim = await claimByNumber('CLM-2026-1003');

    const uploaded = await request(app)
      .post(`${BASE}/claims/${claim.id}/documents`)
      .set(bearer(customer.token))
      .field('documentType', 'invoice')
      .attach('file', Buffer.from('Synthetic garage invoice 4200.00', 'utf8'), {
        filename: 'garage-invoice.txt',
        contentType: 'text/plain',
      })
      .expect(201);

    const documentId = uploaded.body.data.documents[0].id as string;
    expect(uploaded.body.data.documents[0].scanStatus).toBe('pending');
    expect(uploaded.body.data.documents[0].sha256).toMatch(/^[0-9a-f]{64}$/);

    // The queue worker is disabled in tests; simulate a clean scan.
    await getPool().query(`UPDATE documents SET scan_status = 'clean' WHERE id = $1`, [documentId]);
    const completeness = await request(app)
      .post(`${BASE}/claims/${claim.id}/completeness`)
      .set(bearer(customer.token))
      .expect(200);
    expect(completeness.body.data.status).toBe('under_review');

    const download = await request(app)
      .get(`${BASE}/documents/${documentId}`)
      .set(bearer(customer.token))
      .expect(200);
    expect(download.headers['content-type']).toContain('text/plain');
    expect(download.text).toBe('Synthetic garage invoice 4200.00');
    expect(download.headers['x-content-type-options']).toBe('nosniff');

    const auditLog = await getPool().query<{ action: string }>(
      `SELECT action FROM document_access_log WHERE document_id = $1`,
      [documentId],
    );
    expect(auditLog.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['upload', 'download']),
    );
  });

  it('blocks evidence access across policyholders and anonymous callers', async () => {
    const ava = await login('customer@insurecore.test');
    const noah = await login('noah@insurecore.test');
    const claim = await claimByNumber('CLM-2026-1003');

    const uploaded = await request(app)
      .post(`${BASE}/claims/${claim.id}/documents`)
      .set(bearer(ava.token))
      .field('documentType', 'photo')
      .attach('file', Buffer.from('Synthetic photo bytes', 'utf8'), {
        filename: 'damage.txt',
        contentType: 'text/plain',
      })
      .expect(201);
    const documentId = uploaded.body.data.documents[0].id as string;

    await request(app).get(`${BASE}/documents/${documentId}`).expect(401);
    await request(app)
      .get(`${BASE}/documents/${documentId}`)
      .set(bearer(noah.token))
      .expect(403);
  });

  it('rejects content that does not match the declared MIME type', async () => {
    const customer = await login('customer@insurecore.test');
    const claim = await claimByNumber('CLM-2026-1003');

    const response = await request(app)
      .post(`${BASE}/claims/${claim.id}/documents`)
      .set(bearer(customer.token))
      .field('documentType', 'identity')
      .attach('file', Buffer.from([0x00, 0x01, 0x02, 0x03]), {
        filename: 'malware.txt',
        contentType: 'text/plain',
      })
      .expect(422);
    expect(response.body.error.code).toBe('DOCUMENT_INVALID');
  });

  it('rejects evidence on a withdrawn claim', async () => {
    const customer = await login('customer@insurecore.test');
    const claim = await claimByNumber('CLM-2026-1005');

    await request(app)
      .post(`${BASE}/claims/${claim.id}/documents`)
      .set(bearer(customer.token))
      .field('documentType', 'other')
      .attach('file', Buffer.from('late evidence', 'utf8'), {
        filename: 'late.txt',
        contentType: 'text/plain',
      })
      .expect(409);
  });

  it('exposes the append-only audit trail to administrators only', async () => {
    const admin = await login('admin@insurecore.test');
    const customer = await login('customer@insurecore.test');

    await request(app).get(`${BASE}/audit`).set(bearer(customer.token)).expect(403);

    const response = await request(app)
      .get(`${BASE}/audit?pageSize=10`)
      .set(bearer(admin.token))
      .expect(200);
    expect(response.body.meta.total).toBeGreaterThanOrEqual(3);
    expect(response.body.data[0].eventHash).toMatch(/^[0-9a-f]{64}$/);
    expect(response.body.data[0].prevHash).toBeDefined();

    const filtered = await request(app)
      .get(`${BASE}/audit?action=system.seeded`)
      .set(bearer(admin.token))
      .expect(200);
    expect(filtered.body.data.every((event: { action: string }) => event.action === 'system.seeded')).toBe(
      true,
    );

    const verify = await request(app)
      .get(`${BASE}/audit/verify`)
      .set(bearer(admin.token))
      .expect(200);
    expect(verify.body.data.valid).toBe(true);
    expect(verify.body.data.checked).toBeGreaterThanOrEqual(3);
  });

  it('detects tampering with a recorded audit event', async () => {
    const admin = await login('admin@insurecore.test');
    // The application role cannot UPDATE audit_events; simulate an operator
    // bypassing the trigger to prove the hash chain detects tampering.
    await getPool().query('ALTER TABLE audit_events DISABLE TRIGGER USER');
    try {
      await getPool().query(
        `UPDATE audit_events
            SET metadata = jsonb_set(metadata, '{tampered}', 'true'::jsonb)
          WHERE id = (SELECT id FROM audit_events ORDER BY occurred_at ASC LIMIT 1)`,
      );
    } finally {
      await getPool().query('ALTER TABLE audit_events ENABLE TRIGGER USER');
    }

    const verify = await request(app)
      .get(`${BASE}/audit/verify`)
      .set(bearer(admin.token))
      .expect(200);
    expect(verify.body.data.valid).toBe(false);
    expect(verify.body.data.brokenAt).toBeTruthy();
  });
});
