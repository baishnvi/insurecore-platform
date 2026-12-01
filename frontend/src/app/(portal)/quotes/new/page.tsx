'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { isoDate } from '@/lib/format';
import {
  Alert,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  inputClass,
} from '@/components/ui';

function NewQuoteForm() {
  const { token } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const requestedProduct = searchParams.get('productId') ?? '';

  const [productId, setProductId] = useState(requestedProduct);
  const [effectiveFrom, setEffectiveFrom] = useState(isoDate(1));
  const [effectiveTo, setEffectiveTo] = useState(isoDate(366));
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [risk, setRisk] = useState<Record<string, string>>({
    age: '35',
    region: 'urban',
    usage: 'private',
    propertyAge: '15',
    construction: 'masonry',
    travelers: '2',
    destination: 'domestic',
    tripPurpose: 'leisure',
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const products = useQuery({
    queryKey: ['products'],
    queryFn: () => api.products.list(token!),
    enabled: Boolean(token),
  });

  // The first product is the default until the user picks one. Deriving it
  // avoids a setState-in-effect render cascade.
  const effectiveProductId = productId || products.data?.items[0]?.id || '';

  const detail = useQuery({
    queryKey: ['product', effectiveProductId],
    queryFn: () => api.products.get(token!, effectiveProductId),
    enabled: Boolean(token && effectiveProductId),
  });

  const activeVersion = detail.data?.data.versions[0];

  // Required coverages are checked until the user overrides them; storing only
  // explicit choices keeps the derived value correct when a product loads.
  const chosenCodes = useMemo(
    () =>
      activeVersion
        ? activeVersion.coverages
            .filter((coverage) => selected[coverage.code] ?? Boolean(coverage.required))
            .map((coverage) => coverage.code)
        : [],
    [activeVersion, selected],
  );

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!activeVersion) {
      setError('Select a product first.');
      return;
    }
    if (effectiveTo <= effectiveFrom) {
      setError('Coverage end date must be after the start date.');
      return;
    }
    if (chosenCodes.length === 0) {
      setError('Select at least one coverage.');
      return;
    }
    setSubmitting(true);
    try {
      const numericRisk: Record<string, string | number | boolean> = {};
      for (const [key, value] of Object.entries(risk)) {
        if (!value) continue;
        numericRisk[key] = ['age', 'propertyAge', 'travelers'].includes(key) ? Number(value) : value;
      }
      const result = await api.quotes.create(token!, {
        productId: effectiveProductId,
        effectiveFrom,
        effectiveTo,
        risk: numericRisk,
        coverages: chosenCodes.map((code) => ({ code })),
      });
      await queryClient.invalidateQueries({ queryKey: ['quotes'] });
      router.push(`/quotes/${result.data.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The quote could not be created.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Quotes"
        title="Start a quote"
        description="Choose a product, coverage period and risk details. Pricing, eligibility and referral decisions are calculated server-side."
      />

      <form onSubmit={onSubmit} className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="space-y-5">
          <Card>
            <h2 className="text-sm font-semibold">Product</h2>
            <div className="mt-4">
              <Field label="Insurance product" htmlFor="productId">
                <select
                  id="productId"
                  className={inputClass}
                  value={effectiveProductId}
                  onChange={(event) => {
                    setProductId(event.target.value);
                    setSelected({});
                  }}
                >
                  {products.data?.items.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name} ({product.code})
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {detail.data ? (
              <p className="mt-3 text-[11px] leading-5 text-sand-400">
                {detail.data.data.description || 'No product description recorded.'}
              </p>
            ) : null}
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Coverage period</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Effective from" htmlFor="effectiveFrom">
                <input
                  id="effectiveFrom"
                  type="date"
                  className={inputClass}
                  value={effectiveFrom}
                  min={isoDate(0)}
                  onChange={(event) => setEffectiveFrom(event.target.value)}
                />
              </Field>
              <Field label="Effective to" htmlFor="effectiveTo">
                <input
                  id="effectiveTo"
                  type="date"
                  className={inputClass}
                  value={effectiveTo}
                  min={effectiveFrom}
                  onChange={(event) => setEffectiveTo(event.target.value)}
                />
              </Field>
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Risk details</h2>
            <p className="mt-1 text-[11px] text-sand-400">
              These values feed the rule-versioned pricing engine.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Age" htmlFor="age">
                <input
                  id="age"
                  type="number"
                  min={18}
                  max={100}
                  className={inputClass}
                  value={risk.age}
                  onChange={(event) => setRisk({ ...risk, age: event.target.value })}
                />
              </Field>
              <Field label="Region" htmlFor="region">
                <select
                  id="region"
                  className={inputClass}
                  value={risk.region}
                  onChange={(event) => setRisk({ ...risk, region: event.target.value })}
                >
                  <option value="urban">Urban</option>
                  <option value="suburban">Suburban</option>
                  <option value="rural">Rural</option>
                </select>
              </Field>
              <Field label="Vehicle usage" htmlFor="usage">
                <select
                  id="usage"
                  className={inputClass}
                  value={risk.usage}
                  onChange={(event) => setRisk({ ...risk, usage: event.target.value })}
                >
                  <option value="private">Private</option>
                  <option value="commercial">Commercial</option>
                </select>
              </Field>
              <Field label="Property age (years)" htmlFor="propertyAge">
                <input
                  id="propertyAge"
                  type="number"
                  min={0}
                  max={200}
                  className={inputClass}
                  value={risk.propertyAge}
                  onChange={(event) => setRisk({ ...risk, propertyAge: event.target.value })}
                />
              </Field>
              <Field label="Construction" htmlFor="construction">
                <select
                  id="construction"
                  className={inputClass}
                  value={risk.construction}
                  onChange={(event) => setRisk({ ...risk, construction: event.target.value })}
                >
                  <option value="masonry">Masonry</option>
                  <option value="timber">Timber frame</option>
                </select>
              </Field>
              <Field label="Travellers" htmlFor="travelers">
                <input
                  id="travelers"
                  type="number"
                  min={1}
                  max={20}
                  className={inputClass}
                  value={risk.travelers}
                  onChange={(event) => setRisk({ ...risk, travelers: event.target.value })}
                />
              </Field>
              <Field label="Destination" htmlFor="destination">
                <select
                  id="destination"
                  className={inputClass}
                  value={risk.destination}
                  onChange={(event) => setRisk({ ...risk, destination: event.target.value })}
                >
                  <option value="domestic">Domestic</option>
                  <option value="europe">Europe</option>
                  <option value="worldwide">Worldwide</option>
                </select>
              </Field>
              <Field label="Trip purpose" htmlFor="tripPurpose">
                <select
                  id="tripPurpose"
                  className={inputClass}
                  value={risk.tripPurpose}
                  onChange={(event) => setRisk({ ...risk, tripPurpose: event.target.value })}
                >
                  <option value="leisure">Leisure</option>
                  <option value="business">Business</option>
                </select>
              </Field>
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <h2 className="text-sm font-semibold">Coverages</h2>
            <p className="mt-1 text-[11px] text-sand-400">
              Limits and deductibles come from the active product version.
            </p>
            {!detail.data && productId ? <Loading label="Loading coverages…" /> : null}
            <div className="mt-4 space-y-2">
              {activeVersion?.coverages.map((coverage) => (
                <label
                  key={coverage.id}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 p-3 transition hover:bg-white/[0.03]"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-mint-400"
                    checked={selected[coverage.code] ?? Boolean(coverage.required)}
                    onChange={(event) =>
                      setSelected({ ...selected, [coverage.code]: event.target.checked })
                    }
                  />
                  <span className="flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{coverage.name}</span>
                      {coverage.required ? (
                        <span className="text-[10px] uppercase tracking-wide text-amber-400">
                          Required
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-1 block text-[11px] text-sand-400">
                      Limit {coverage.limitAmount} · Deductible {coverage.deductible}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">What happens next</h2>
            <ol className="mt-3 space-y-2 text-xs leading-5 text-sand-400">
              <li>1. The API prices the quote with the pinned rule version.</li>
              <li>2. High-risk premiums are referred to an underwriter.</li>
              <li>3. Accepting a quoted quote issues exactly one policy.</li>
            </ol>
            {error ? (
              <div className="mt-4">
                <Alert title="Quote not created">{error}</Alert>
              </div>
            ) : null}
            <Button type="submit" disabled={submitting} className="mt-4 w-full">
              {submitting ? 'Pricing…' : 'Create quote'}
            </Button>
          </Card>
        </div>
      </form>
    </div>
  );
}

export default function NewQuotePage() {
  return (
    <Suspense fallback={<Loading label="Preparing quote form…" />}>
      <NewQuoteForm />
    </Suspense>
  );
}
