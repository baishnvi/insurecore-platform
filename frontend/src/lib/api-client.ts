import { z } from 'zod';

/**
 * Browser-side API contract. Server-side validation is authoritative; these
 * schemas only protect the UI from malformed or unexpected payloads.
 */
const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(
  /\/+$/,
  '',
);

export const responseMetaSchema = z
  .object({
    requestId: z.string().min(1),
  })
  .passthrough();

export function envelopeSchema<T extends z.ZodType>(data: T) {
  return z.object({
    data,
    meta: responseMetaSchema,
  });
}

const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().optional(),
    details: z.unknown().optional(),
  }),
});

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(
    code: string,
    message: string,
    status: number,
    requestId?: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.details = details;
  }
}

export interface ApiRequestOptions<T> {
  schema: z.ZodType<T>;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface PaginationMeta {
  requestId: string;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export async function apiRequestWithMeta<T>(
  path: string,
  options: ApiRequestOptions<T>,
): Promise<{ data: T; meta: Record<string, unknown> & { requestId: string } }> {
  const url = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = { Accept: 'application/json' };

  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      credentials: 'include',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal ?? AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError('NETWORK_ERROR', 'Unable to reach the InsureCore API', 0);
  }

  const rawBody = await response.text();
  let json: unknown = null;
  if (rawBody) {
    try {
      json = JSON.parse(rawBody);
    } catch {
      json = null;
    }
  }

  if (!response.ok) {
    const parsedError = errorEnvelopeSchema.safeParse(json);
    if (parsedError.success) {
      throw new ApiError(
        parsedError.data.error.code,
        parsedError.data.error.message,
        response.status,
        parsedError.data.error.requestId,
        parsedError.data.error.details,
      );
    }
    throw new ApiError(
      'HTTP_ERROR',
      `Request failed with status ${response.status}`,
      response.status,
    );
  }

  const parsed = envelopeSchema(options.schema).safeParse(json);
  if (!parsed.success) {
    throw new ApiError(
      'INVALID_RESPONSE',
      'The API returned an unexpected response',
      response.status,
      undefined,
      parsed.error.issues,
    );
  }

  return { data: parsed.data.data, meta: parsed.data.meta };
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions<T>): Promise<T> {
  const envelope = await apiRequestWithMeta(path, options);
  return envelope.data;
}
