import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, apiRequest, getApiBaseUrl } from '@/lib/api-client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const healthSchema = z.object({ status: z.string() });

describe('api client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('unwraps the standard success envelope', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: { status: 'ok' },
        meta: { requestId: 'req-1' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await apiRequest('/health', { schema: healthSchema });

    expect(result).toEqual({ status: 'ok' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${getApiBaseUrl()}/health`);
  });

  it('sends auth and idempotency headers without leaking the token into the URL', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ data: { status: 'ok' }, meta: { requestId: 'req-2' } }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/health', {
      schema: healthSchema,
      method: 'POST',
      body: { ok: true },
      token: 'access-token',
      idempotencyKey: 'idem-123',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).not.toContain('access-token');
    expect(headers.Authorization).toBe('Bearer access-token');
    expect(headers['Idempotency-Key']).toBe('idem-123');
    expect(init.body).toBe(JSON.stringify({ ok: true }));
  });

  it('maps API error envelopes to a typed ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: {
              code: 'CLAIM_ALREADY_DECIDED',
              message: 'Claim has already been approved',
              requestId: 'req-3',
            },
          },
          409,
        ),
      ),
    );

    await expect(apiRequest('/claims/1/approve', { schema: healthSchema })).rejects.toMatchObject({
      name: 'ApiError',
      code: 'CLAIM_ALREADY_DECIDED',
      status: 409,
      requestId: 'req-3',
    });
  });

  it('rejects malformed success payloads instead of rendering untrusted shapes', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(jsonResponse({ data: { status: 42 }, meta: { requestId: 'r' } })),
        ),
    );

    await expect(apiRequest('/health', { schema: healthSchema })).rejects.toBeInstanceOf(ApiError);
    await expect(apiRequest('/health', { schema: healthSchema })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('normalizes network failures without exposing internals', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('socket hang up')));

    await expect(apiRequest('/health', { schema: healthSchema })).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
      message: 'Unable to reach the InsureCore API',
    });
  });
});
