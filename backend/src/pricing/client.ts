import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../http/errors.js';
import { Decimal, money } from '../lib/money.js';

export interface PricingCoverageInput {
  code: string;
  limit: string;
  deductible: string;
}

export interface PricingRequest {
  productCode: string;
  ruleVersionId: string;
  ruleConfig: Record<string, unknown>;
  effectiveFrom: string;
  effectiveTo: string;
  risk: Record<string, unknown>;
  coverages: PricingCoverageInput[];
}

export interface PricingComponent {
  code: string;
  label: string;
  amount: string;
  basis: Record<string, unknown>;
}

export interface PricingResult {
  eligible: boolean;
  premium: string | null;
  currency: 'USD';
  components: PricingComponent[];
  reasons: string[];
  ruleVersionId: string;
}

export interface PricingClient {
  calculate(input: PricingRequest): Promise<PricingResult>;
}

const componentSchema = z.object({
  code: z.string(),
  label: z.string().default(''),
  amount: z.string().regex(/^-?\d+\.\d{2}$/),
  basis: z.record(z.string(), z.unknown()).default({}),
});

const pricingDataSchema = z.object({
  eligible: z.boolean(),
  premium: z
    .string()
    .regex(/^\d+\.\d{2}$/)
    .nullable(),
  currency: z.literal('USD'),
  components: z.array(componentSchema).default([]),
  reasons: z.array(z.string()).default([]),
  ruleVersionId: z.string().uuid(),
});

export function createHttpPricingClient(baseUrl = env.PRICING_SERVICE_URL): PricingClient {
  return {
    async calculate(input) {
      let response: Response;
      try {
        response = await fetch(`${baseUrl.replace(/\/+$/, '')}/pricing/quote`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Service-Token': env.ANALYTICS_SERVICE_TOKEN,
          },
          body: JSON.stringify({
            productCode: input.productCode,
            ruleVersionId: input.ruleVersionId,
            ruleConfig: input.ruleConfig,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo,
            risk: input.risk,
            coverages: input.coverages,
          }),
          signal: AbortSignal.timeout(env.PRICING_TIMEOUT_MS),
        });
      } catch {
        throw new AppError(
          'SERVICE_UNAVAILABLE',
          'Premium engine is unavailable; please retry shortly',
        );
      }

      if (!response.ok) {
        throw new AppError(
          'SERVICE_UNAVAILABLE',
          'Premium engine could not process this request',
        );
      }

      const json: unknown = await response.json().catch(() => null);
      const envelope = z.object({ data: pricingDataSchema }).safeParse(json);
      if (!envelope.success) {
        throw new AppError('SERVICE_UNAVAILABLE', 'Premium engine returned an invalid response');
      }
      const data = envelope.data.data;
      return {
        eligible: data.eligible,
        premium: data.premium,
        currency: data.currency,
        components: data.components,
        reasons: data.reasons,
        ruleVersionId: data.ruleVersionId,
      };
    },
  };
}

/**
 * Deterministic local implementation used by tests and offline development.
 * The Python engine remains the authoritative pricing service in the deployed stack.
 */
export function createInProcessPricingClient(): PricingClient {
  return {
    async calculate(input) {
      const config = input.ruleConfig;
      const baseRate = String(config.base_rate ?? '0.01');
      const minPremium = String(config.minimum_premium ?? '100.00');
      const taxRate = String(config.tax_rate ?? '0.05');
      const age = Number(input.risk.age ?? 35);
      const region = String(input.risk.region ?? 'suburban');
      const excluded = Array.isArray(config.exclusions)
        ? (config.exclusions as string[])
        : ['commercial_use'];

      const reasons: string[] = [];
      if (Number.isNaN(age) || age < 18 || age > 100) reasons.push('AGE_NOT_ELIGIBLE');
      if (excluded.includes(String(input.risk.usage ?? ''))) reasons.push('EXCLUDED_USAGE');
      if (input.risk.exported === true) reasons.push('EXCLUDED_RISK');
      if (reasons.length > 0) {
        return {
          eligible: false,
          premium: null,
          currency: 'USD',
          components: [],
          reasons,
          ruleVersionId: input.ruleVersionId,
        };
      }

      const ageFactor = age < 26 ? '1.25' : age > 65 ? '1.15' : '1.00';
      const regionFactor = region === 'urban' ? '1.20' : region === 'rural' ? '0.90' : '1.00';
      const coverages = Array.isArray(config.coverage_rates)
        ? (config.coverage_rates as Array<{ code?: string; rate?: string }>)
        : [];
      const components: PricingComponent[] = [];
      let subtotal = new Decimal(0);

      for (const coverage of input.coverages) {
        const configured = coverages.find((entry) => entry.code === coverage.code);
        const rate = String(configured?.rate ?? baseRate);
        const amount = new Decimal(coverage.limit)
          .times(rate)
          .times(ageFactor)
          .times(regionFactor)
          .toDecimalPlaces(2);
        subtotal = subtotal.plus(amount);
        components.push({
          code: coverage.code,
          label: coverage.code,
          amount: amount.toFixed(2),
          basis: { base_rate: rate, age_factor: ageFactor, region_factor: regionFactor },
        });
      }

      const tax = subtotal.times(taxRate).toDecimalPlaces(2);
      if (tax.greaterThan(0)) {
        components.push({ code: 'tax', label: 'Taxes and fees', amount: tax.toFixed(2), basis: { tax_rate: taxRate } });
      }
      const total = Decimal.max(subtotal.plus(tax), minPremium);
      return {
        eligible: true,
        premium: money(total),
        currency: 'USD',
        components,
        reasons: [],
        ruleVersionId: input.ruleVersionId,
      };
    },
  };
}

export function createPricingClient(): PricingClient {
  return env.NODE_ENV === 'test' ? createInProcessPricingClient() : createHttpPricingClient();
}
