import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

// Monorepo-local development reads the root .env. Docker injects env directly.
loadDotenv({ path: resolve(process.cwd(), '../.env'), quiet: true });
loadDotenv({ quiet: true });

const DEV_ACCESS_SECRET = 'dev-only-access-secret-change-me-000000000000';
const DEV_REFRESH_SECRET = 'dev-only-refresh-secret-change-me-00000000000';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1).default('insurecore-api'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_BASE_PATH: z
    .string()
    .regex(/^\/[a-z0-9/_-]*$/i, 'API_BASE_PATH must start with "/"')
    .default('/api/v1'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  DATABASE_URL: z
    .string()
    .default('postgresql://insurecore:insurecore_local_only@localhost:5432/insurecore'),
  MIGRATION_DATABASE_URL: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

  REDIS_URL: z.string().default('redis://localhost:6379'),
  QUEUE_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  JWT_ACCESS_SECRET: z.string().min(32).default(DEV_ACCESS_SECRET),
  JWT_REFRESH_SECRET: z.string().min(32).default(DEV_REFRESH_SECRET),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().min(3600).default(604800),
  JWT_ISSUER: z.string().default('insurecore'),
  JWT_AUDIENCE: z.string().default('insurecore-web'),
  AUTH_COOKIE_NAME: z.string().default('insurecore_refresh'),
  AUTH_COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  ENCRYPTION_KEY: z
    .string()
    .default('dev-only-encryption-key-change-me!!')
    .describe('32+ character key for AES-256-GCM field encryption'),

  PRICING_SERVICE_URL: z.string().default('http://localhost:8000'),
  ANALYTICS_SERVICE_TOKEN: z.string().default('sandbox-analytics-token'),
  PRICING_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(5000),

  PAYMENT_PROVIDER: z.enum(['inprocess', 'sandbox']).default('inprocess'),
  PAYMENT_API_BASE_URL: z.string().default('http://localhost:4010'),
  PAYMENT_API_KEY: z.string().default('sandbox-payment-key'),
  PAYMENT_WEBHOOK_SECRET: z.string().default('sandbox-payment-webhook-secret'),
  PAYMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(5000),

  NOTIFICATION_API_BASE_URL: z.string().default('http://localhost:4010'),
  NOTIFICATION_API_KEY: z.string().default('sandbox-notify-key'),
  NOTIFICATION_WEBHOOK_SECRET: z.string().default('sandbox-notify-webhook-secret'),
  NOTIFICATION_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(3000),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_ROOT: z.string().default('../infra/storage'),
  S3_ENDPOINT: z.string().default('http://localhost:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('insurecore-documents'),
  S3_ACCESS_KEY: z.string().default('sandbox-minio-access'),
  S3_SECRET_KEY: z.string().default('sandbox-minio-secret'),
  DOCUMENT_SIGNING_SECRET: z.string().default('dev-only-document-signing-secret-000000'),

  SANDBOX_PORT: z.coerce.number().int().min(1).max(65535).default(4010),
  TEST_DATABASE_URL: z.string().optional(),

  BACKUP_DIR: z.string().default('./infra/backups'),
  CADDY_DOMAIN: z.string().default('localhost'),
});

export type AppEnv = z.infer<typeof envSchema>;

function loadEnv(): AppEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    process.stderr.write(`Invalid environment configuration for: ${keys}\n`);
    throw new Error('Invalid environment configuration');
  }

  const data = parsed.data;
  if (data.NODE_ENV === 'production') {
    if (data.JWT_ACCESS_SECRET === DEV_ACCESS_SECRET || data.JWT_REFRESH_SECRET === DEV_REFRESH_SECRET) {
      throw new Error('Default development JWT secrets are forbidden in production');
    }
    if (data.ENCRYPTION_KEY.startsWith('dev-only-')) {
      throw new Error('Default development encryption key is forbidden in production');
    }
  }
  return data;
}

export const env = loadEnv();

export const corsOrigins: string[] = env.CORS_ORIGIN.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

export const isTest = env.NODE_ENV === 'test';
export const isProduction = env.NODE_ENV === 'production';
