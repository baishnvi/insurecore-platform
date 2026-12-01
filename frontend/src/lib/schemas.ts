import { z } from 'zod';

/**
 * Browser-side response contracts. The API and database remain the source of
 * truth; these schemas reject malformed payloads before rendering.
 */

const nullableString = z.string().nullable().optional();
const dateish = z.union([z.string(), z.date()]).nullable().optional();

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string().min(1),
  roles: z.array(z.string()),
  status: z.string().optional(),
  profile: z
    .object({
      phone: nullableString,
      dateOfBirth: nullableString,
      nationalId: nullableString,
      bankAccount: nullableString,
    })
    .passthrough()
    .optional(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const sessionSchema = z.object({
  accessToken: z.string().min(10),
  expiresIn: z.number().optional(),
  user: authUserSchema,
});
export type SessionPayload = z.infer<typeof sessionSchema>;

export const productSummarySchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  status: z.string(),
  versionCount: z.number().optional(),
  createdAt: dateish,
});
export type ProductSummary = z.infer<typeof productSummarySchema>;

export const coverageSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  limitAmount: z.string(),
  deductible: z.string(),
  rate: z.string().optional(),
  exclusions: z.array(z.string()).optional(),
  required: z.boolean().optional(),
});
export type Coverage = z.infer<typeof coverageSchema>;

export const productVersionSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: z.string().optional(),
  effectiveFrom: z.string(),
  effectiveTo: z.string(),
  coverages: z.array(coverageSchema),
});

export const productDetailSchema = productSummarySchema.extend({
  versions: z.array(productVersionSchema),
  rules: z
    .array(
      z
        .object({
          id: z.string(),
          version: z.number(),
          config: z.record(z.string(), z.unknown()),
          effectiveFrom: z.string(),
          effectiveTo: z.string(),
        })
        .passthrough(),
    )
    .optional(),
});
export type ProductDetail = z.infer<typeof productDetailSchema>;

export const quoteCoverageSchema = z.object({
  coverageId: z.string().optional(),
  code: z.string(),
  name: z.string(),
  limit: z.string(),
  deductible: z.string(),
  premiumShare: z.string(),
});

export const quoteSchema = z.object({
  id: z.string().uuid(),
  quoteNumber: z.string(),
  customerId: z.string(),
  customerName: z.string().optional(),
  customerEmail: z.string().optional(),
  productId: z.string(),
  productCode: z.string(),
  productName: z.string(),
  productVersion: z.number().optional(),
  ruleVersion: z.number().optional(),
  status: z.string(),
  risk: z.record(z.string(), z.unknown()),
  effectiveFrom: z.string(),
  effectiveTo: z.string(),
  premiumTotal: z.string(),
  pricingBreakdown: z
    .array(
      z
        .object({ code: z.string(), label: z.string().optional(), amount: z.string(), basis: z.unknown() })
        .passthrough(),
    )
    .optional(),
  decisionReasons: z.array(z.string()).optional(),
  validUntil: dateish,
  version: z.number().optional(),
  createdAt: dateish,
  coverages: z.array(quoteCoverageSchema).optional(),
});
export type Quote = z.infer<typeof quoteSchema>;

export const policyVersionSchema = z
  .object({
    id: z.string(),
    version: z.number(),
    premiumTotal: z.string(),
    coverage: z.array(z.record(z.string(), z.unknown())).optional(),
    effectiveFrom: z.string(),
    effectiveTo: z.string(),
    createdAt: dateish,
  })
  .passthrough();

export const policySchema = z.object({
  id: z.string().uuid(),
  policyNumber: z.string(),
  quoteId: z.string(),
  customerId: z.string(),
  customerName: z.string().optional(),
  customerEmail: z.string().optional(),
  productCode: z.string(),
  productName: z.string(),
  productVersion: z.number().optional(),
  status: z.string(),
  effectiveFrom: z.string(),
  effectiveTo: z.string(),
  premiumTotal: z.string(),
  currency: z.string(),
  currentVersion: z.number(),
  risk: z.record(z.string(), z.unknown()).optional(),
  createdAt: dateish,
  versions: z.array(policyVersionSchema).optional(),
  premiumComponents: z
    .array(z.object({ code: z.string(), amount: z.string(), basis: z.unknown() }))
    .optional(),
  insuredParties: z
    .array(
      z
        .object({
          id: z.string(),
          fullName: z.string(),
          dateOfBirth: z.string().nullable().optional(),
          relationship: z.string(),
        })
        .passthrough(),
    )
    .optional(),
  endorsements: z.array(z.record(z.string(), z.unknown())).optional(),
  renewals: z.array(z.record(z.string(), z.unknown())).optional(),
});
export type Policy = z.infer<typeof policySchema>;

export const claimDocumentSchema = z.object({
  id: z.string(),
  originalName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  sha256: z.string().optional(),
  scanStatus: z.string(),
  documentType: z.string(),
  linkStatus: z.string().optional(),
  createdAt: dateish,
});

export const claimDecisionSchema = z.object({
  id: z.string(),
  version: z.number(),
  decision: z.string(),
  approvedAmount: nullableString,
  deductibleApplied: nullableString,
  reasonCodes: z.array(z.string()),
  notes: nullableString,
  decidedBy: z.string().optional(),
  decidedByName: nullableString,
  decidedAt: dateish,
  supersededBy: nullableString,
});

export const claimEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  fromStatus: nullableString,
  toStatus: nullableString,
  actorId: nullableString,
  createdAt: dateish,
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const appealSchema = z
  .object({
    id: z.string(),
    decisionId: z.string().optional(),
    grounds: z.string(),
    status: z.string(),
    outcome: nullableString,
    submittedBy: nullableString,
    submittedByName: nullableString,
    createdAt: dateish,
    decidedAt: dateish,
  })
  .passthrough();

export const claimSchema = z.object({
  id: z.string().uuid(),
  claimNumber: z.string(),
  policyId: z.string(),
  policyNumber: z.string(),
  claimantId: z.string(),
  claimantName: z.string().optional(),
  claimantEmail: z.string().optional(),
  productCode: z.string().optional(),
  productName: z.string().optional(),
  status: z.string(),
  incidentAt: z.string(),
  reportedAt: dateish,
  claimType: z.string(),
  claimedAmount: z.string(),
  approvedAmount: nullableString,
  currency: z.string(),
  description: z.string(),
  duplicateOfClaimId: nullableString,
  assignedTo: nullableString,
  currentDecisionId: nullableString,
  version: z.number(),
  createdAt: dateish,
  policy: z
    .object({ effectiveFrom: z.string(), effectiveTo: z.string(), risk: z.record(z.string(), z.unknown()).optional() })
    .optional(),
  documents: z.array(claimDocumentSchema),
  decisions: z.array(claimDecisionSchema),
  events: z.array(claimEventSchema),
  appeals: z.array(appealSchema).optional(),
  settlement: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type Claim = z.infer<typeof claimSchema>;

export const settlementSchema = z
  .object({
    id: z.string(),
    claimId: z.string(),
    decisionId: z.string().optional(),
    amount: z.string(),
    currency: z.string(),
    status: z.string(),
    approvedBy: nullableString,
    paidAt: dateish,
    createdAt: dateish,
    updatedAt: dateish,
    paymentStatus: nullableString,
    provider: nullableString,
    providerRef: nullableString,
    failureCode: nullableString,
  })
  .passthrough();
export type Settlement = z.infer<typeof settlementSchema>;

export const paymentSchema = z
  .object({
    id: z.string(),
    settlement_id: z.string().optional(),
    amount: z.string(),
    currency: z.string().optional(),
    status: z.string(),
    provider_ref: nullableString,
    failure_code: nullableString,
  })
  .passthrough();

export const auditEventSchema = z.object({
  id: z.string(),
  occurredAt: dateish,
  actorId: nullableString,
  actorRole: nullableString,
  action: z.string(),
  resourceType: z.string(),
  resourceId: nullableString,
  requestId: nullableString,
  metadata: z.record(z.string(), z.unknown()).optional(),
  prevHash: z.string(),
  eventHash: z.string(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

export const userSummarySchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  status: z.string(),
  roles: z.array(z.string()),
  createdAt: dateish,
});
export type UserSummary = z.infer<typeof userSummarySchema>;

export const portfolioReportSchema = z
  .object({
    generatedAt: z.string().optional(),
    currency: z.string().optional(),
    totals: z.record(z.string(), z.unknown()).optional(),
    byProduct: z.array(z.record(z.string(), z.unknown())).optional(),
    byStatus: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .passthrough();
export type PortfolioReport = z.infer<typeof portfolioReportSchema>;

export const claimsReportSchema = z
  .object({
    generatedAt: z.string().optional(),
    totals: z.record(z.string(), z.unknown()).optional(),
    byStatus: z.array(z.record(z.string(), z.unknown())).optional(),
    byType: z.array(z.record(z.string(), z.unknown())).optional(),
    settlements: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export const underwritingReportSchema = z
  .object({
    generatedAt: z.string().optional(),
    totals: z.record(z.string(), z.unknown()).optional(),
    byStatus: z.array(z.record(z.string(), z.unknown())).optional(),
    referralRate: z.unknown().optional(),
  })
  .passthrough();
