import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { hashSnapshot, sha256, stableStringify } from '../lib/crypto.js';
import { getPool } from '../db/pool.js';

export interface AuditEntry {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
}

/**
 * Appends an audit event with a SHA-256 hash chain. The database trigger blocks
 * UPDATE/DELETE, so tampering is detectable and prevented. Must run inside the
 * same transaction as the business write it describes.
 */
export async function appendAudit(client: PoolClient, entry: AuditEntry): Promise<string> {
  await client.query('SELECT pg_advisory_xact_lock(918273645)');
  const previous = await client.query<{ event_hash: string }>(
    'SELECT event_hash FROM audit_events ORDER BY occurred_at DESC, id DESC LIMIT 1',
  );
  const prevHash = previous.rows[0]?.event_hash ?? 'GENESIS';
  const occurredAt = entry.occurredAt ?? new Date();
  const payload = {
    actorId: entry.actorId ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId ?? null,
    requestId: entry.requestId ?? null,
    occurredAt: occurredAt.toISOString(),
    beforeHash: entry.before === undefined ? null : hashSnapshot(entry.before),
    afterHash: entry.after === undefined ? null : hashSnapshot(entry.after),
    metadata: entry.metadata ?? {},
  };
  const eventHash = sha256(`${prevHash}|${stableStringify(payload)}`);
  const id = randomUUID();

  await client.query(
    `INSERT INTO audit_events
       (id, occurred_at, actor_id, actor_role, action, resource_type, resource_id,
        request_id, before_hash, after_hash, metadata, prev_hash, event_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      id,
      occurredAt,
      entry.actorId ?? null,
      entry.actorRole ?? null,
      entry.action,
      entry.resourceType,
      entry.resourceId ?? null,
      entry.requestId ?? null,
      payload.beforeHash,
      payload.afterHash,
      JSON.stringify(entry.metadata ?? {}),
      prevHash,
      eventHash,
    ],
  );

  return id;
}

/** Audit outside a transaction (e.g. failed login attempts). */
export async function appendStandaloneAudit(entry: AuditEntry): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await appendAudit(client, entry);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
