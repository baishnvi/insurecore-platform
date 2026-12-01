import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, resolve } from 'node:path';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { AppError } from '../http/errors.js';

export interface StorageAdapter {
  readonly provider: 'local' | 's3';
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

function assertSafeKey(key: string): string {
  const normalized = normalize(key).replace(/\\/g, '/');
  if (
    normalized.startsWith('../') ||
    normalized.includes('/../') ||
    normalized.startsWith('/') ||
    !/^[A-Za-z0-9/_.-]+$/.test(normalized)
  ) {
    throw new AppError('DOCUMENT_INVALID', 'Invalid storage key');
  }
  return normalized;
}

export function createLocalStorage(root = env.STORAGE_ROOT): StorageAdapter {
  const absoluteRoot = resolve(process.cwd(), root);
  return {
    provider: 'local',
    async put(key, data) {
      const safe = assertSafeKey(key);
      const path = join(absoluteRoot, safe);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data, { mode: 0o600 });
    },
    async get(key) {
      const safe = assertSafeKey(key);
      return readFile(join(absoluteRoot, safe));
    },
    async remove(key) {
      const safe = assertSafeKey(key);
      await rm(join(absoluteRoot, safe), { force: true });
    },
  };
}

export function createS3Storage(): StorageAdapter {
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY,
      secretAccessKey: env.S3_SECRET_KEY,
    },
  });
  return {
    provider: 's3',
    async put(key, data, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: assertSafeKey(key),
          Body: data,
          ContentType: contentType,
          ServerSideEncryption: 'AES256',
        }),
      );
    },
    async get(key) {
      const response = await client.send(
        new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: assertSafeKey(key) }),
      );
      if (!response.Body) throw new AppError('DOCUMENT_NOT_FOUND', 'Stored object is empty');
      return Buffer.from(await response.Body.transformToByteArray());
    },
    async remove(key) {
      const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
      await client.send(
        new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: assertSafeKey(key) }),
      );
    },
  };
}

export function createStorage(): StorageAdapter {
  return env.STORAGE_DRIVER === 's3' ? createS3Storage() : createLocalStorage();
}

export { createReadStream };
