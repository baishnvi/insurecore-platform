import {
  ApiError,
  apiRequestWithMeta,
  getApiBaseUrl,
  type PaginationMeta,
} from '@/lib/api-client';
import {
  auditEventSchema,
  claimSchema,
  claimsReportSchema,
  paymentSchema,
  policySchema,
  portfolioReportSchema,
  productDetailSchema,
  productSummarySchema,
  quoteSchema,
  sessionSchema,
  settlementSchema,
  underwritingReportSchema,
  userSummarySchema,
  authUserSchema,
  type AuditEvent,
  type Claim,
  type Policy,
  type ProductDetail,
  type ProductSummary,
  type Quote,
  type Settlement,
  type UserSummary,
} from '@/lib/schemas';
import { z } from 'zod';

export interface Page<T> {
  items: T[];
  meta: PaginationMeta;
}

function toPage<T>(data: T[], meta: Record<string, unknown>): Page<T> {
  const pageMeta = meta as unknown as PaginationMeta;
  return {
    items: data,
    meta: {
      requestId: pageMeta.requestId ?? '',
      page: Number(pageMeta.page ?? 1),
      pageSize: Number(pageMeta.pageSize ?? data.length),
      total: Number(pageMeta.total ?? data.length),
      totalPages: Number(pageMeta.totalPages ?? 1),
    },
  };
}

async function list<T>(
  path: string,
  itemSchema: z.ZodType<T>,
  token: string,
): Promise<Page<T>> {
  const { data, meta } = await apiRequestWithMeta(path, {
    schema: z.array(itemSchema),
    token,
  });
  return toPage(data, meta);
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const api = {
  login(input: { email: string; password: string }) {
    return apiRequestWithMeta('/auth/login', {
      method: 'POST',
      body: input,
      schema: sessionSchema,
    });
  },
  register(input: { email: string; password: string; fullName: string; phone?: string }) {
    return apiRequestWithMeta('/auth/register', {
      method: 'POST',
      body: input,
      schema: sessionSchema,
    });
  },
  refresh() {
    return apiRequestWithMeta('/auth/refresh', { method: 'POST', schema: sessionSchema });
  },
  logout() {
    return apiRequestWithMeta('/auth/logout', {
      method: 'POST',
      schema: z.object({ loggedOut: z.boolean() }),
    });
  },
  me(token: string) {
    return apiRequestWithMeta('/auth/me', { schema: authUserSchema, token });
  },
  updateProfile(
    token: string,
    input: {
      fullName?: string;
      phone?: string;
      dateOfBirth?: string;
      nationalId?: string;
      bankAccount?: string;
    },
  ) {
    return apiRequestWithMeta('/users/me', {
      method: 'PATCH',
      body: input,
      schema: authUserSchema,
      token,
    });
  },

  products: {
    list(token: string) {
      return list('/products', productSummarySchema, token);
    },
    get(token: string, id: string) {
      return apiRequestWithMeta(`/products/${id}`, { schema: productDetailSchema, token });
    },
    create(
      token: string,
      input: {
        code: string;
        name: string;
        description?: string;
        effectiveFrom: string;
        effectiveTo: string;
        ruleConfig: Record<string, unknown>;
        coverages: Array<{
          code: string;
          name: string;
          limitAmount: string;
          deductible?: string;
          rate?: string;
          required?: boolean;
        }>;
      },
    ) {
      return apiRequestWithMeta('/products', {
        method: 'POST',
        body: input,
        schema: productDetailSchema,
        token,
      });
    },
    addVersion(
      token: string,
      productId: string,
      input: {
        effectiveFrom: string;
        effectiveTo: string;
        ruleConfig: Record<string, unknown>;
        coverages: Array<{
          code: string;
          name: string;
          limitAmount: string;
          deductible?: string;
          rate?: string;
          required?: boolean;
        }>;
      },
    ) {
      return apiRequestWithMeta(`/products/${productId}/versions`, {
        method: 'POST',
        body: input,
        schema: productDetailSchema,
        token,
      });
    },
  },

  quotes: {
    list(
      token: string,
      params: { status?: string; page?: number; pageSize?: number } = {},
    ) {
      return list(`/quotes${query(params)}`, quoteSchema, token);
    },
    get(token: string, id: string) {
      return apiRequestWithMeta(`/quotes/${id}`, { schema: quoteSchema, token });
    },
    create(
      token: string,
      input: {
        productId: string;
        customerId?: string;
        effectiveFrom: string;
        effectiveTo: string;
        risk: Record<string, string | number | boolean>;
        coverages: Array<{ code: string; limit?: string; deductible?: string }>;
      },
    ) {
      return apiRequestWithMeta('/quotes', {
        method: 'POST',
        body: input,
        schema: quoteSchema,
        token,
      });
    },
    accept(token: string, id: string) {
      return apiRequestWithMeta(`/quotes/${id}/accept`, {
        method: 'POST',
        schema: policySchema,
        token,
      });
    },
    underwrite(
      token: string,
      id: string,
      input: { decision: 'approve' | 'decline' | 'refer'; reasonCodes: string[]; notes?: string },
    ) {
      return apiRequestWithMeta(`/quotes/${id}/underwriting`, {
        method: 'POST',
        body: input,
        schema: quoteSchema,
        token,
      });
    },
  },

  policies: {
    list(token: string, params: { status?: string; page?: number; pageSize?: number } = {}) {
      return list(`/policies${query(params)}`, policySchema, token);
    },
    get(token: string, id: string) {
      return apiRequestWithMeta(`/policies/${id}`, { schema: policySchema, token });
    },
    endorse(
      token: string,
      id: string,
      idempotencyKey: string,
      input: {
        type: 'coverage_change' | 'party_change' | 'address_change';
        effectiveDate: string;
        details: Record<string, unknown>;
      },
    ) {
      return apiRequestWithMeta(`/policies/${id}/endorsements`, {
        method: 'POST',
        body: input,
        schema: z.object({ endorsement: z.record(z.string(), z.unknown()), policy: policySchema }),
        token,
        idempotencyKey,
      });
    },
    renew(token: string, id: string, idempotencyKey: string, renewalDate?: string) {
      return apiRequestWithMeta(`/policies/${id}/renewals`, {
        method: 'POST',
        body: renewalDate ? { renewalDate } : {},
        schema: z.object({ renewal: z.record(z.string(), z.unknown()), policy: policySchema }),
        token,
        idempotencyKey,
      });
    },
  },

  claims: {
    list(
      token: string,
      params: {
        status?: string;
        assignedToMe?: boolean;
        page?: number;
        pageSize?: number;
      } = {},
    ) {
      return list(`/claims${query(params)}`, claimSchema, token);
    },
    get(token: string, id: string) {
      return apiRequestWithMeta(`/claims/${id}`, { schema: claimSchema, token });
    },
    create(
      token: string,
      input: {
        policyId: string;
        incidentAt: string;
        claimType: string;
        claimedAmount: string;
        description: string;
      },
    ) {
      return apiRequestWithMeta('/claims', {
        method: 'POST',
        body: input,
        schema: claimSchema,
        token,
      });
    },
    requestCompleteness(token: string, id: string) {
      return apiRequestWithMeta(`/claims/${id}/completeness`, {
        method: 'POST',
        schema: claimSchema,
        token,
      });
    },
    assign(token: string, id: string) {
      return apiRequestWithMeta(`/claims/${id}/assign`, {
        method: 'POST',
        body: {},
        schema: claimSchema,
        token,
      });
    },
    decide(
      token: string,
      id: string,
      input: {
        decision: 'approved' | 'partially_approved' | 'rejected';
        approvedAmount?: string;
        reasonCodes: string[];
        notes?: string;
      },
    ) {
      return apiRequestWithMeta(`/claims/${id}/decisions`, {
        method: 'POST',
        body: input,
        schema: claimSchema,
        token,
      });
    },
    appeal(token: string, id: string, grounds: string) {
      return apiRequestWithMeta(`/claims/${id}/appeals`, {
        method: 'POST',
        body: { grounds },
        schema: claimSchema,
        token,
      });
    },
    decideAppeal(
      token: string,
      appealId: string,
      input: { outcome: 'overturned' | 'upheld'; notes?: string },
    ) {
      return apiRequestWithMeta(`/appeals/${appealId}/decision`, {
        method: 'POST',
        body: input,
        schema: claimSchema,
        token,
      });
    },
    upload(
      token: string,
      id: string,
      file: File,
      documentType: string,
    ): Promise<Claim> {
      const form = new FormData();
      form.append('documentType', documentType);
      form.append('file', file);
      return uploadClaimDocument(token, id, form);
    },
    createSettlement(token: string, id: string, idempotencyKey: string) {
      return apiRequestWithMeta(`/claims/${id}/settlements`, {
        method: 'POST',
        body: {},
        schema: z
          .object({ settlement: settlementSchema, claim: claimSchema })
          .passthrough(),
        token,
        idempotencyKey,
      });
    },
    paySettlement(
      token: string,
      claimId: string,
      settlementId: string,
      idempotencyKey: string,
    ) {
      return apiRequestWithMeta(
        `/claims/${claimId}/settlements/${settlementId}/pay`,
        {
          method: 'POST',
          body: {},
          schema: z
            .object({ settlement: settlementSchema, payment: paymentSchema })
            .passthrough(),
          token,
          idempotencyKey,
        },
      );
    },
  },

  settlements: {
    list(token: string, params: { status?: string; page?: number; pageSize?: number } = {}) {
      return list(`/settlements${query(params)}`, settlementSchema, token);
    },
  },

  users: {
    list(
      token: string,
      params: { role?: string; q?: string; page?: number; pageSize?: number } = {},
    ) {
      return list(`/users${query(params)}`, userSummarySchema, token);
    },
    grantRole(token: string, id: string, role: string) {
      return apiRequestWithMeta(`/users/${id}/roles`, {
        method: 'POST',
        body: { role },
        schema: authUserSchema,
        token,
      });
    },
    revokeRole(token: string, id: string, role: string) {
      return apiRequestWithMeta(`/users/${id}/roles/${role}`, {
        method: 'DELETE',
        schema: authUserSchema,
        token,
      });
    },
  },

  audit: {
    list(token: string, params: { action?: string; page?: number; pageSize?: number } = {}) {
      return list(`/audit${query(params)}`, auditEventSchema, token);
    },
    verify(token: string) {
      return apiRequestWithMeta('/audit/verify', {
        schema: z.object({ valid: z.boolean(), checked: z.number(), brokenAt: z.string().nullable() }),
        token,
      });
    },
  },

  analytics: {
    portfolio(token: string) {
      return apiRequestWithMeta('/analytics/portfolio', {
        schema: portfolioReportSchema,
        token,
      });
    },
    claims(token: string) {
      return apiRequestWithMeta('/analytics/claims', { schema: claimsReportSchema, token });
    },
    underwriting(token: string) {
      return apiRequestWithMeta('/analytics/underwriting', {
        schema: underwritingReportSchema,
        token,
      });
    },
  },
};

/**
 * Multipart upload cannot use the JSON envelope helper because the body must be
 * FormData, so it mirrors the same error handling contract.
 */
async function uploadClaimDocument(token: string, claimId: string, form: FormData): Promise<Claim> {
  const base = getApiBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${base.replace(/\/+$/, '')}/claims/${claimId}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      credentials: 'include',
    });
  } catch {
    throw new ApiError('NETWORK_ERROR', 'Unable to reach the InsureCore API', 0);
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const envelope = json as {
      error?: { code?: string; message?: string; requestId?: string; details?: unknown };
    } | null;
    throw new ApiError(
      envelope?.error?.code ?? 'HTTP_ERROR',
      envelope?.error?.message ?? `Upload failed with status ${response.status}`,
      response.status,
      envelope?.error?.requestId,
      envelope?.error?.details,
    );
  }
  return claimSchema.parse((json as { data: unknown }).data);
}

export type {
  AuditEvent,
  Claim,
  Policy,
  ProductDetail,
  ProductSummary,
  Quote,
  Settlement,
  UserSummary,
};

export async function downloadDocument(
  token: string,
  documentId: string,
  filename: string,
): Promise<void> {
  const base = getApiBaseUrl();
  const response = await fetch(`${base}/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(
      'DOCUMENT_UNAVAILABLE',
      'The document could not be downloaded',
      response.status,
    );
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
