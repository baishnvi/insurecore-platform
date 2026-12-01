import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { appendAudit } from '../audit/audit.js';
import { hashPassword } from '../auth/service.js';
import { getPool, withTransaction } from '../db/pool.js';
import { createLocalStorage } from '../integrations/storage.js';
import { createInProcessPricingClient } from '../pricing/client.js';
import { encryptSensitive } from '../lib/crypto.js';
import { logger } from '../observability/logger.js';

export const DEMO_PASSWORD = 'InsureCore!2026';

const DEMO_USERS = [
  { key: 'admin', email: 'admin@insurecore.test', name: 'Priya Raman', role: 'admin', phone: '+15550001001' },
  { key: 'underwriter', email: 'underwriter@insurecore.test', name: 'Marcus Webb', role: 'underwriter', phone: '+15550001002' },
  { key: 'claims', email: 'claims@insurecore.test', name: 'Lena Ortiz', role: 'claims_officer', phone: '+15550001003' },
  { key: 'finance', email: 'finance@insurecore.test', name: 'Omar Haddad', role: 'finance_officer', phone: '+15550001004' },
  { key: 'agent', email: 'agent@insurecore.test', name: 'Sofia Kim', role: 'agent', phone: '+15550001005' },
  { key: 'customer', email: 'customer@insurecore.test', name: 'Ava Thompson', role: 'policyholder', phone: '+15550002001' },
  { key: 'customer2', email: 'noah@insurecore.test', name: 'Noah Patel', role: 'policyholder', phone: '+15550002002' },
] as const;

function day(offset: number): string {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function number(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

async function truncateAll(client: PoolClient): Promise<void> {
  await client.query(`
    TRUNCATE TABLE job_attempts, jobs, webhook_events, audit_events, payments, settlements,
      appeals, claim_decisions, document_access_log, claim_documents, documents, claim_events,
      claims, premium_components, policy_versions, insured_parties, renewals, endorsements,
      policies, quote_coverages, quote_decisions, quotes, rule_versions, coverages,
      product_versions, products, refresh_tokens, idempotency_keys, customer_profiles,
      user_roles, users RESTART IDENTITY CASCADE
  `);
}

export async function seedDatabase(): Promise<void> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  await withTransaction(async (client) => {
    await truncateAll(client);

    const userIds = new Map<string, string>();
    for (const user of DEMO_USERS) {
      const id = randomUUID();
      userIds.set(user.key, id);
      await client.query(
        `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1,$2,$3,$4)`,
        [id, user.email, passwordHash, user.name],
      );
      await client.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2)`, [
        id,
        user.role,
      ]);
      await client.query(
        `INSERT INTO customer_profiles (user_id, phone, date_of_birth, national_id_encrypted, bank_account_encrypted)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          id,
          user.phone,
          user.role === 'policyholder' ? '1990-04-12' : '1985-09-23',
          encryptSensitive(`Synthetic-ID-${user.key}-4482`),
          user.role === 'policyholder' ? encryptSensitive(`****${user.key === 'customer' ? '4242' : '7788'}`) : null,
        ],
      );
    }

    const adminId = userIds.get('admin')!;
    const underwriterId = userIds.get('underwriter')!;
    const claimsId = userIds.get('claims')!;
    const financeId = userIds.get('finance')!;
    const agentId = userIds.get('agent')!;
    const customerId = userIds.get('customer')!;
    const customer2Id = userIds.get('customer2')!;

    interface SeedProduct {
      code: string;
      name: string;
      description: string;
      coverages: Array<{
        code: string;
        name: string;
        limit: string;
        deductible: string;
        rate: string;
        required?: boolean;
        exclusions?: string[];
      }>;
      config: Record<string, unknown>;
    }

    const products: SeedProduct[] = [
      {
        code: 'AUTO_GUARD',
        name: 'AutoGuard Comprehensive',
        description: 'Private passenger vehicle cover with collision, theft and third-party liability.',
        coverages: [
          { code: 'collision', name: 'Collision', limit: '50000.00', deductible: '500.00', rate: '0.018000', required: true },
          { code: 'theft', name: 'Theft and vandalism', limit: '25000.00', deductible: '250.00', rate: '0.012000' },
          { code: 'liability', name: 'Third-party liability', limit: '100000.00', deductible: '0.00', rate: '0.009000', required: true },
        ],
        config: {
          base_rate: '0.01',
          minimum_premium: '450.00',
          tax_rate: '0.08',
          underwriting_referral_threshold: '2200.00',
          quote_validity_days: 30,
          claim_reporting_window_days: 90,
          exclusions: ['commercial_use', 'racing'],
          coverage_rates: [
            { code: 'collision', rate: '0.018000' },
            { code: 'theft', rate: '0.012000' },
            { code: 'liability', rate: '0.009000' },
          ],
        },
      },
      {
        code: 'HOME_SHIELD',
        name: 'HomeShield Property',
        description: 'Owner-occupied home cover for fire, flood and burglary.',
        coverages: [
          { code: 'fire', name: 'Fire and smoke', limit: '150000.00', deductible: '1000.00', rate: '0.007000', required: true },
          { code: 'flood', name: 'Flood', limit: '60000.00', deductible: '1500.00', rate: '0.011000' },
          { code: 'burglary', name: 'Burglary', limit: '40000.00', deductible: '500.00', rate: '0.006000' },
        ],
        config: {
          base_rate: '0.007',
          minimum_premium: '300.00',
          tax_rate: '0.06',
          underwriting_referral_threshold: '2500.00',
          quote_validity_days: 30,
          claim_reporting_window_days: 120,
          exclusions: ['commercial_use', 'vacant_property'],
          coverage_rates: [
            { code: 'fire', rate: '0.007000' },
            { code: 'flood', rate: '0.011000' },
            { code: 'burglary', rate: '0.006000' },
          ],
        },
      },
      {
        code: 'TRAVEL_SAFE',
        name: 'TravelSafe Global',
        description: 'Single-trip international travel cover for medical, baggage and cancellation.',
        coverages: [
          { code: 'medical', name: 'Emergency medical', limit: '100000.00', deductible: '250.00', rate: '0.010000', required: true },
          { code: 'baggage', name: 'Baggage', limit: '5000.00', deductible: '100.00', rate: '0.008000' },
          { code: 'cancellation', name: 'Trip cancellation', limit: '10000.00', deductible: '200.00', rate: '0.006000' },
        ],
        config: {
          base_rate: '0.009',
          minimum_premium: '120.00',
          tax_rate: '0.05',
          underwriting_referral_threshold: '1800.00',
          quote_validity_days: 14,
          claim_reporting_window_days: 60,
          exclusions: ['commercial_use'],
          coverage_rates: [
            { code: 'medical', rate: '0.010000' },
            { code: 'baggage', rate: '0.008000' },
            { code: 'cancellation', rate: '0.006000' },
          ],
        },
      },
    ];

    interface SeededProduct {
      id: string;
      code: string;
      versionId: string;
      ruleId: string;
      ruleConfig: Record<string, unknown>;
      coverageIds: Record<string, string>;
      limits: Record<string, { limit: string; deductible: string }>;
    }

    const seeded = new Map<string, SeededProduct>();
    for (const product of products) {
      const productId = randomUUID();
      const versionId = randomUUID();
      const ruleId = randomUUID();
      await client.query(`INSERT INTO products (id, code, name, description) VALUES ($1,$2,$3,$4)`, [
        productId,
        product.code,
        product.name,
        product.description,
      ]);
      await client.query(
        `INSERT INTO product_versions (id, product_id, version, effective_from, effective_to)
         VALUES ($1,$2,1,$3,$4)`,
        [versionId, productId, day(-365), day(365 * 2)],
      );
      const coverageIds: Record<string, string> = {};
      const limits: Record<string, { limit: string; deductible: string }> = {};
      for (const coverage of product.coverages) {
        const coverageId = randomUUID();
        coverageIds[coverage.code] = coverageId;
        limits[coverage.code] = { limit: coverage.limit, deductible: coverage.deductible };
        await client.query(
          `INSERT INTO coverages
            (id, product_version_id, code, name, limit_amount, deductible, rate, exclusions, required)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            coverageId,
            versionId,
            coverage.code,
            coverage.name,
            coverage.limit,
            coverage.deductible,
            coverage.rate,
            JSON.stringify(coverage.exclusions ?? []),
            coverage.required ?? false,
          ],
        );
      }
      await client.query(
        `INSERT INTO rule_versions
          (id, product_id, version, config, checksum, effective_from, effective_to)
         VALUES ($1,$2,1,$3,$4,$5,$6)`,
        [
          ruleId,
          productId,
          JSON.stringify(product.config),
          randomUUID().replace(/-/g, ''),
          day(-365),
          day(365 * 2),
        ],
      );
      seeded.set(product.code, {
        id: productId,
        code: product.code,
        versionId,
        ruleId,
        ruleConfig: product.config,
        coverageIds,
        limits,
      });
    }

    const pricing = createInProcessPricingClient();

    async function createPolicy(args: {
      productCode: string;
      customerId: string;
      risk: Record<string, string | number | boolean>;
      selected: string[];
      effectiveFrom: string;
      effectiveTo: string;
      createdBy: string;
      policyNumber: string;
    }): Promise<{ policyId: string; quoteId: string; premium: string; versionId: string }> {
      const product = seeded.get(args.productCode)!;
      const premiumResult = await pricing.calculate({
        productCode: product.code,
        ruleVersionId: product.ruleId,
        ruleConfig: product.ruleConfig,
        effectiveFrom: args.effectiveFrom,
        effectiveTo: args.effectiveTo,
        risk: args.risk,
        coverages: args.selected.map((code) => ({
          code,
          ...product.limits[code]!,
        })),
      });
      if (!premiumResult.eligible || !premiumResult.premium) {
        throw new Error(`Seed pricing failed for ${args.productCode}`);
      }
      const quoteId = randomUUID();
      const policyId = randomUUID();
      const versionId = randomUUID();
      await client.query(
        `INSERT INTO quotes
          (id, quote_number, customer_id, created_by, product_version_id, rule_version_id, status,
           risk_snapshot, effective_from, effective_to, premium_total, pricing_breakdown, valid_until)
         VALUES ($1,$2,$3,$4,$5,$6,'accepted',$7,$8,$9,$10,$11,now() + interval '30 days')`,
        [
          quoteId,
          `Q-${number('SEED')}`,
          args.customerId,
          args.createdBy,
          product.versionId,
          product.ruleId,
          JSON.stringify(args.risk),
          args.effectiveFrom,
          args.effectiveTo,
          premiumResult.premium,
          JSON.stringify(premiumResult.components),
        ],
      );
      for (const code of args.selected) {
        await client.query(
          `INSERT INTO quote_coverages (quote_id, coverage_id, selected_limit, deductible, premium_share)
           VALUES ($1,$2,$3,$4,$5)`,
          [
            quoteId,
            product.coverageIds[code],
            product.limits[code]!.limit,
            product.limits[code]!.deductible,
            premiumResult.components.find((component) => component.code === code)?.amount ?? '0.00',
          ],
        );
      }
      await client.query(
        `INSERT INTO policies
          (id, policy_number, quote_id, customer_id, product_version_id, rule_version_id,
           risk_snapshot, status, effective_from, effective_to, premium_total, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,$11)`,
        [
          policyId,
          args.policyNumber,
          quoteId,
          args.customerId,
          product.versionId,
          product.ruleId,
          JSON.stringify(args.risk),
          args.effectiveFrom,
          args.effectiveTo,
          premiumResult.premium,
          args.createdBy,
        ],
      );
      await client.query(
        `INSERT INTO policy_versions
          (id, policy_id, version, premium_total, coverage_snapshot, effective_from, effective_to, created_by)
         VALUES ($1,$2,1,$3,$4,$5,$6,$7)`,
        [
          versionId,
          policyId,
          premiumResult.premium,
          JSON.stringify(
            args.selected.map((code) => ({
              code,
              name: products.find((entry) => entry.code === args.productCode)!.coverages.find(
                (coverage) => coverage.code === code,
              )!.name,
              limit: product.limits[code]!.limit,
              deductible: product.limits[code]!.deductible,
            })),
          ),
          args.effectiveFrom,
          args.effectiveTo,
          args.createdBy,
        ],
      );
      for (const component of premiumResult.components) {
        await client.query(
          `INSERT INTO premium_components (policy_version_id, code, amount, calc_basis)
           VALUES ($1,$2,$3,$4)`,
          [versionId, component.code, component.amount, JSON.stringify(component.basis)],
        );
      }
      const customer = await client.query<{ full_name: string; date_of_birth: string | null }>(
        `SELECT u.full_name, p.date_of_birth::text AS date_of_birth FROM users u
           LEFT JOIN customer_profiles p ON p.user_id = u.id WHERE u.id = $1`,
        [args.customerId],
      );
      await client.query(
        `INSERT INTO insured_parties (policy_id, full_name, date_of_birth, relationship)
         VALUES ($1,$2,$3,'self')`,
        [policyId, customer.rows[0]?.full_name ?? 'Policyholder', customer.rows[0]?.date_of_birth ?? null],
      );
      return { policyId, quoteId, premium: premiumResult.premium, versionId };
    }

    const autoPolicy = await createPolicy({
      productCode: 'AUTO_GUARD',
      customerId,
      risk: { age: 34, region: 'suburban', usage: 'private', vehicleYear: 2022, annualMileage: 12000 },
      selected: ['collision', 'theft', 'liability'],
      effectiveFrom: day(-60),
      effectiveTo: day(305),
      createdBy: agentId,
      policyNumber: 'P-2026-AUTO-1001',
    });
    const homePolicy = await createPolicy({
      productCode: 'HOME_SHIELD',
      customerId: customer2Id,
      risk: { age: 41, region: 'urban', usage: 'private', propertyAge: 22, rebuildValue: 420000 },
      selected: ['fire', 'flood', 'burglary'],
      effectiveFrom: day(-120),
      effectiveTo: day(245),
      createdBy: agentId,
      policyNumber: 'P-2026-HOME-2001',
    });
    const travelPolicy = await createPolicy({
      productCode: 'TRAVEL_SAFE',
      customerId,
      risk: { age: 34, region: 'suburban', usage: 'private', destination: 'Portugal', tripDays: 12 },
      selected: ['medical', 'baggage', 'cancellation'],
      effectiveFrom: day(-10),
      effectiveTo: day(20),
      createdBy: agentId,
      policyNumber: 'P-2026-TRIP-3001',
    });

    // A fresh quote that the customer can accept in the demo.
    const autoProduct = seeded.get('AUTO_GUARD')!;
    const quotedPremium = await pricing.calculate({
      productCode: autoProduct.code,
      ruleVersionId: autoProduct.ruleId,
      ruleConfig: autoProduct.ruleConfig,
      effectiveFrom: day(1),
      effectiveTo: day(366),
      risk: { age: 29, region: 'urban', usage: 'private' },
      coverages: ['collision', 'theft', 'liability'].map((code) => ({
        code,
        ...autoProduct.limits[code]!,
      })),
    });
    const quotedQuoteId = randomUUID();
    await client.query(
      `INSERT INTO quotes
        (id, quote_number, customer_id, created_by, product_version_id, rule_version_id, status,
         risk_snapshot, effective_from, effective_to, premium_total, pricing_breakdown, valid_until)
       VALUES ($1,$2,$3,$4,$5,$6,'quoted',$7,$8,$9,$10,$11,now() + interval '30 days')`,
      [
        quotedQuoteId,
        `Q-${number('SEED')}`,
        customerId,
        customerId,
        autoProduct.versionId,
        autoProduct.ruleId,
        JSON.stringify({ age: 29, region: 'urban', usage: 'private' }),
        day(1),
        day(366),
        quotedPremium.premium,
        JSON.stringify(quotedPremium.components),
      ],
    );
    for (const code of ['collision', 'theft', 'liability']) {
      await client.query(
        `INSERT INTO quote_coverages (quote_id, coverage_id, selected_limit, deductible, premium_share)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          quotedQuoteId,
          autoProduct.coverageIds[code],
          autoProduct.limits[code]!.limit,
          autoProduct.limits[code]!.deductible,
          quotedPremium.components.find((component) => component.code === code)?.amount ?? '0.00',
        ],
      );
    }

    // A referred quote awaiting underwriter action.
    const homeUnderwriting = seeded.get('HOME_SHIELD')!;
    const referredId = randomUUID();
    await client.query(
      `INSERT INTO quotes
        (id, quote_number, customer_id, created_by, product_version_id, rule_version_id, status,
         risk_snapshot, effective_from, effective_to, premium_total, pricing_breakdown, decision_reasons, valid_until)
       VALUES ($1,$2,$3,$4,$5,$6,'referred',$7,$8,$9,'2600.00','[]',$10,now() + interval '30 days')`,
      [
        referredId,
        `Q-${number('SEED')}`,
        customer2Id,
        agentId,
        homeUnderwriting.versionId,
        homeUnderwriting.ruleId,
        JSON.stringify({ age: 41, region: 'urban', usage: 'private', rebuildValue: 900000 }),
        day(1),
        day(366),
        ['SUM_INSURED_ABOVE_AUTO_LIMIT'],
      ],
    );
    for (const code of ['fire', 'flood', 'burglary']) {
      await client.query(
        `INSERT INTO quote_coverages (quote_id, coverage_id, selected_limit, deductible, premium_share)
         VALUES ($1,$2,$3,$4,'0.00')`,
        [
          referredId,
          homeUnderwriting.coverageIds[code],
          homeUnderwriting.limits[code]!.limit,
          homeUnderwriting.limits[code]!.deductible,
        ],
      );
    }

    // Claim 1: fully approved, evidenced, settled and paid.
    const settledClaimId = randomUUID();
    await client.query(
      `INSERT INTO claims
        (id, claim_number, policy_id, claimant_id, status, incident_at, claim_type, claimed_amount,
         approved_amount, description, assigned_to)
       VALUES ($1,$2,$3,$4,'approved',$5,'collision','3200.00','2700.00',$6,$7)`,
      [
        settledClaimId,
        'CLM-2026-1001',
        autoPolicy.policyId,
        customerId,
        day(-14),
        'Rear-end collision at a low-speed intersection; bumper and tail-light damage.',
        claimsId,
      ],
    );
    const docId = randomUUID();
    const storageKey = `claims/${settledClaimId}/${docId}/repair-estimate.txt`;
    const storage = createLocalStorage();
    const docContent = Buffer.from('Synthetic repair estimate: bumper 1200.00, tail light 600.00, labour 900.00', 'utf8');
    await storage.put(storageKey, docContent, 'text/plain');
    await client.query(
      `INSERT INTO documents
        (id, owner_id, storage_provider, storage_key, original_name, mime_type, size_bytes, sha256, scan_status)
       VALUES ($1,$2,'local',$3,'repair-estimate.txt','text/plain',$4,$5,'clean')`,
      [docId, customerId, storageKey, docContent.length, randomUUID().replace(/-/g, '')],
    );
    await client.query(
      `INSERT INTO claim_documents (claim_id, document_id, document_type, status, linked_by)
       VALUES ($1,$2,'invoice','accepted',$3)`,
      [settledClaimId, docId, customerId],
    );
    const decisionId = randomUUID();
    await client.query(
      `INSERT INTO claim_decisions
        (id, claim_id, version, decision, approved_amount, deductible_applied, reason_codes, notes, decided_by)
       VALUES ($1,$2,1,'approved','2700.00','500.00',$3,$4,$5)`,
      [
        decisionId,
        settledClaimId,
        ['COVERED_COLLISION', 'DEDUCTIBLE_APPLIED'],
        'Estimate verified against policy coverage.',
        claimsId,
      ],
    );
    await client.query(`UPDATE claims SET current_decision_id = $2 WHERE id = $1`, [
      settledClaimId,
      decisionId,
    ]);
    const settlementId = randomUUID();
    await client.query(
      `INSERT INTO settlements
        (id, claim_id, decision_id, amount, status, idempotency_key, approved_by, paid_at)
       VALUES ($1,$2,$3,'2700.00','paid','seed-settlement-1001',$4,now() - interval '2 days')`,
      [settlementId, settledClaimId, decisionId, financeId],
    );
    await client.query(
      `INSERT INTO payments
        (id, settlement_id, provider, provider_ref, amount, status, idempotency_key)
       VALUES ($1,$2,'inprocess-sandbox',$3,'2700.00','succeeded','seed-payment-1001')`,
      [randomUUID(), settlementId, `pay_seed_${settlementId.slice(0, 8)}`],
    );
    await client.query(`UPDATE claims SET status = 'settled' WHERE id = $1`, [settledClaimId]);
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, payload)
       VALUES ($1,'claim.submitted',NULL,'submitted',$2,'{}'),
              ($1,'claim.decided','under_review','approved',$3,'{}'),
              ($1,'claim.settled','settlement_pending','settled',$4,'{}')`,
      [settledClaimId, customerId, claimsId, financeId],
    );

    // Claim 2: under review with evidence.
    const reviewClaimId = randomUUID();
    await client.query(
      `INSERT INTO claims
        (id, claim_number, policy_id, claimant_id, status, incident_at, claim_type, claimed_amount,
         description, assigned_to)
       VALUES ($1,'CLM-2026-1002',$2,$3,'under_review',$4,'fire','18000.00',$5,$6)`,
      [
        reviewClaimId,
        homePolicy.policyId,
        customer2Id,
        day(-6),
        'Kitchen fire caused smoke and cabinet damage; fire service report attached.',
        claimsId,
      ],
    );
    const reviewDocId = randomUUID();
    const reviewKey = `claims/${reviewClaimId}/${reviewDocId}/fire-report.txt`;
    await storage.put(reviewKey, Buffer.from('Synthetic fire service report', 'utf8'), 'text/plain');
    await client.query(
      `INSERT INTO documents
        (id, owner_id, storage_provider, storage_key, original_name, mime_type, size_bytes, sha256, scan_status)
       VALUES ($1,$2,'local',$3,'fire-report.txt','text/plain',30,$4,'clean')`,
      [reviewDocId, customer2Id, reviewKey, randomUUID().replace(/-/g, '')],
    );
    await client.query(
      `INSERT INTO claim_documents (claim_id, document_id, document_type, status, linked_by)
       VALUES ($1,$2,'police_report','accepted',$3)`,
      [reviewClaimId, reviewDocId, customer2Id],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, payload)
       VALUES ($1,'claim.submitted',NULL,'submitted',$2,'{}'),
              ($1,'claim.assigned','submitted','under_review',$3,'{}')`,
      [reviewClaimId, customer2Id, claimsId],
    );

    // Claim 3: information requested, no evidence yet.
    const infoClaimId = randomUUID();
    await client.query(
      `INSERT INTO claims
        (id, claim_number, policy_id, claimant_id, status, incident_at, claim_type, claimed_amount, description)
       VALUES ($1,'CLM-2026-1003',$2,$3,'information_requested',$4,'theft','4200.00',$5)`,
      [
        infoClaimId,
        autoPolicy.policyId,
        customerId,
        day(-2),
        'Catalytic converter removed overnight while parked on the street.',
      ],
    );
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, payload)
       VALUES ($1,'claim.submitted',NULL,'submitted',$2,'{}'),
              ($1,'claim.completeness_checked','submitted','information_requested',$2,'{}')`,
      [infoClaimId, customerId],
    );

    // Claim 4: rejected for an excluded commercial use, with a live decision.
    const rejectedClaimId = randomUUID();
    await client.query(
      `INSERT INTO claims
        (id, claim_number, policy_id, claimant_id, status, incident_at, claim_type, claimed_amount,
         approved_amount, description, assigned_to)
       VALUES ($1,'CLM-2026-1004',$2,$3,'rejected',$4,'fire','9000.00','0.00',$5,$6)`,
      [
        rejectedClaimId,
        homePolicy.policyId,
        customer2Id,
        day(-30),
        'Damage during short-term commercial filming at the property.',
        claimsId,
      ],
    );
    const rejectedDecisionId = randomUUID();
    await client.query(
      `INSERT INTO claim_decisions
        (id, claim_id, version, decision, approved_amount, deductible_applied, reason_codes, notes, decided_by)
       VALUES ($1,$2,1,'rejected','0.00','0.00',$3,$4,$5)`,
      [
        rejectedDecisionId,
        rejectedClaimId,
        ['EXCLUDED_COMMERCIAL_USE'],
        'Risk snapshot records commercial use, which the policy excludes.',
        claimsId,
      ],
    );
    await client.query(`UPDATE claims SET current_decision_id = $2 WHERE id = $1`, [
      rejectedClaimId,
      rejectedDecisionId,
    ]);
    await client.query(
      `INSERT INTO claim_events (claim_id, event_type, from_status, to_status, actor_id, payload)
       VALUES ($1,'claim.submitted',NULL,'submitted',$2,'{}'),
              ($1,'claim.decided','under_review','rejected',$3,'{}')`,
      [rejectedClaimId, customer2Id, claimsId],
    );

    // Claim 5: withdrawn, to exercise the state machine.
    const withdrawnClaimId = randomUUID();
    await client.query(
      `INSERT INTO claims
        (id, claim_number, policy_id, claimant_id, status, incident_at, claim_type, claimed_amount, description)
       VALUES ($1,'CLM-2026-1005',$2,$3,'withdrawn',$4,'medical','800.00',$5)`,
      [
        withdrawnClaimId,
        travelPolicy.policyId,
        customerId,
        day(-1),
        'Minor clinic visit; claimant withdrew after reimbursement from another policy.',
      ],
    );

    // Record who issued the policies and settled the claim for the audit trail.
    await appendAudit(client, {
      actorId: adminId,
      actorRole: 'admin',
      action: 'system.seeded',
      resourceType: 'system',
      resourceId: 'demo-dataset',
      metadata: {
        users: DEMO_USERS.length,
        products: products.length,
        policies: 3,
        claims: 5,
      },
    });
    await appendAudit(client, {
      actorId: financeId,
      actorRole: 'finance_officer',
      action: 'settlement.paid',
      resourceType: 'settlement',
      resourceId: settlementId,
      metadata: { claimId: settledClaimId, amount: '2700.00', seeded: true },
    });
    await appendAudit(client, {
      actorId: underwriterId,
      actorRole: 'underwriter',
      action: 'quote.referred',
      resourceType: 'quote',
      resourceId: referredId,
      metadata: { reason: 'SUM_INSURED_ABOVE_AUTO_LIMIT', seeded: true },
    });
  });

  logger.info('demo dataset seeded');
}

export async function seedCli(): Promise<void> {
  await seedDatabase();
  await getPool().end();
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('/seed.ts')) {
  seedCli().catch((err) => {
    logger.error({ err }, 'seed failed');
    process.exitCode = 1;
  });
}
