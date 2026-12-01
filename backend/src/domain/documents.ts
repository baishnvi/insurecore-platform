import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import type { Request } from 'express';
import { appendAudit } from '../audit/audit.js';
import type { AuthUser } from '../auth/types.js';
import { getPool, withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { sha256 } from '../lib/crypto.js';
import type { QueueAdapter } from '../integrations/queue.js';
import type { StorageAdapter } from '../integrations/storage.js';
import { assertClaimAccess, evaluateCompleteness, loadClaimDetail } from './claims.js';

const ALLOWED_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'text/plain': 'txt',
};

function hasExpectedMagic(mime: string, data: Buffer): boolean {
  if (mime === 'application/pdf') return data.subarray(0, 5).toString() === '%PDF-';
  if (mime === 'image/png') return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8;
  if (mime === 'image/webp') return data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP';
  if (mime === 'text/plain') return !data.includes(0);
  return false;
}

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export async function addClaimDocument(
  user: AuthUser,
  claimId: string,
  file: UploadedFile | undefined,
  documentType: string,
  deps: { storage: StorageAdapter; queue: QueueAdapter },
  request: Request,
): Promise<Record<string, unknown>> {
  if (!file) throw new AppError('DOCUMENT_INVALID', 'A file is required');
  if (!ALLOWED_MIME[file.mimetype]) {
    throw new AppError('DOCUMENT_INVALID', 'Only PDF, PNG, JPEG, WEBP or plain text files are allowed');
  }
  if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
    throw new AppError('DOCUMENT_INVALID', 'File size must be between 1 byte and 10 MB');
  }
  if (!hasExpectedMagic(file.mimetype, file.buffer)) {
    throw new AppError('DOCUMENT_INVALID', 'File content does not match the declared type');
  }
  const claimScope = await assertClaimAccess(user, claimId);
  if (['settled', 'withdrawn', 'rejected'].includes(claimScope.status)) {
    throw new AppError('CLAIM_NOT_REVIEWABLE', 'Evidence cannot be added to this claim');
  }

  const safeName = basename(file.originalname).replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 180) || 'evidence';
  const documentId = randomUUID();
  const storageKey = `claims/${claimId}/${documentId}/${safeName}`;
  const digest = sha256(file.buffer);
  await deps.storage.put(storageKey, file.buffer, file.mimetype);

  const result = await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO documents
        (id, owner_id, storage_provider, storage_key, original_name, mime_type, size_bytes, sha256, scan_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')`,
      [
        documentId,
        user.id,
        deps.storage.provider,
        storageKey,
        safeName,
        file.mimetype,
        file.size,
        digest,
      ],
    );
    await client.query(
      `INSERT INTO claim_documents (claim_id, document_id, document_type, linked_by)
       VALUES ($1,$2,$3,$4)`,
      [claimId, documentId, documentType, user.id],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, actor_id, request_id, payload)
       VALUES ($1,'claim.evidence_uploaded',$2,$3,$4)`,
      [
        claimId,
        user.id,
        request.requestId,
        JSON.stringify({ documentId, documentType, mimeType: file.mimetype, sizeBytes: file.size }),
      ],
    );
    await client.query(
      `INSERT INTO document_access_log (document_id, actor_id, action, request_id, ip_hash)
       VALUES ($1,$2,'upload',$3,$4)`,
      [documentId, user.id, request.requestId, request.ip ? sha256(request.ip) : null],
    );
    await appendAudit(client, {
      actorId: user.id,
      actorRole: user.roles.join(','),
      action: 'document.uploaded',
      resourceType: 'document',
      resourceId: documentId,
      requestId: request.requestId,
      after: { claimId, documentType, mimeType: file.mimetype, sizeBytes: file.size, sha256: digest },
    });
    await evaluateCompleteness(client, claimId, user.id, request.requestId);
    return loadClaimDetail(claimId, client);
  });

  await deps.queue.enqueue('document.scan', `scan:${documentId}`, {
    documentId,
    claimId,
    sha256: digest,
  });

  return result!;
}

export async function getClaimDocumentForDownload(
  user: AuthUser,
  documentId: string,
  requestId: string,
  ip: string | undefined,
): Promise<{ data: Buffer; mimeType: string; filename: string }> {
  const result = await getPool().query<{
    storage_key: string;
    mime_type: string;
    original_name: string;
    claim_id: string;
    deleted_at: Date | null;
  }>(
    `SELECT d.storage_key, d.mime_type, d.original_name, cd.claim_id, d.deleted_at
       FROM documents d JOIN claim_documents cd ON cd.document_id = d.id
      WHERE d.id = $1`,
    [documentId],
  );
  const document = result.rows[0];
  if (!document || document.deleted_at) {
    throw new AppError('DOCUMENT_NOT_FOUND', 'Document not found');
  }
  await assertClaimAccess(user, document.claim_id);
  await getPool().query(
    `INSERT INTO document_access_log (document_id, actor_id, action, request_id, ip_hash)
     VALUES ($1,$2,'download',$3,$4)`,
    [documentId, user.id, requestId, ip ? sha256(ip) : null],
  );
  const { createStorage } = await import('../integrations/storage.js');
  const storage = createStorage();
  return {
    data: await storage.get(document.storage_key),
    mimeType: document.mime_type,
    filename: document.original_name,
  };
}
