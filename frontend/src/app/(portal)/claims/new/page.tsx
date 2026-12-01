'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney, isoDate } from '@/lib/format';
import {
  Alert,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  inputClass,
} from '@/components/ui';

const claimTypes = [
  'collision',
  'theft',
  'fire',
  'flood',
  'burglary',
  'weather',
  'medical',
  'trip_delay',
  'baggage',
  'other',
];

export default function NewClaimPage() {
  const { token } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [policyId, setPolicyId] = useState('');
  const [incidentAt, setIncidentAt] = useState(isoDate(-1));
  const [claimType, setClaimType] = useState('collision');
  const [claimedAmount, setClaimedAmount] = useState('1000.00');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const policies = useQuery({
    queryKey: ['policies', 'claim-intake'],
    queryFn: () => api.policies.list(token!, { status: 'active', pageSize: 50 }),
    enabled: Boolean(token),
  });

  const selectedPolicy = policies.data?.items.find((policy) => policy.id === policyId);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!policyId) {
      setError('Select a policy.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.claims.create(token!, {
        policyId,
        incidentAt,
        claimType,
        claimedAmount,
        description,
      });
      await queryClient.invalidateQueries({ queryKey: ['claims'] });
      router.push(`/claims/${result.data.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The claim could not be submitted.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Claims"
        title="Report a claim"
        description="The API checks the policy period, coverage, exclusions, limits and duplicates before a claim enters the queue."
      />

      <form onSubmit={onSubmit} className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <Card className="space-y-4">
          {error ? <Alert title="Claim not submitted">{error}</Alert> : null}
          <Field
            label="Policy"
            htmlFor="policyId"
            hint="Only policies you can access and that are active are listed."
          >
            <select
              id="policyId"
              className={inputClass}
              value={policyId}
              onChange={(event) => setPolicyId(event.target.value)}
            >
              <option value="">Select a policy…</option>
              {policies.data?.items.map((policy) => (
                <option key={policy.id} value={policy.id}>
                  {policy.policyNumber} · {policy.productName} · {policy.effectiveFrom} to{' '}
                  {policy.effectiveTo}
                </option>
              ))}
            </select>
          </Field>

          {policies.isLoading ? <Loading label="Loading your policies…" /> : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Incident date" htmlFor="incidentAt">
              <input
                id="incidentAt"
                type="date"
                className={inputClass}
                value={incidentAt}
                max={isoDate(0)}
                onChange={(event) => setIncidentAt(event.target.value)}
              />
            </Field>
            <Field label="Claim type" htmlFor="claimType">
              <select
                id="claimType"
                className={inputClass}
                value={claimType}
                onChange={(event) => setClaimType(event.target.value)}
              >
                {claimTypes.map((type) => (
                  <option key={type} value={type}>
                    {type.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="Claimed amount (USD)" htmlFor="claimedAmount">
            <input
              id="claimedAmount"
              inputMode="decimal"
              pattern="^\d+(\.\d{1,2})?$"
              required
              className={inputClass}
              value={claimedAmount}
              onChange={(event) => setClaimedAmount(event.target.value)}
            />
          </Field>

          <Field
            label="What happened?"
            htmlFor="description"
            hint="At least 10 characters. Describe the incident and any third parties."
          >
            <textarea
              id="description"
              rows={6}
              required
              minLength={10}
              maxLength={4000}
              className={inputClass}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>

          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Submitting…' : 'Submit claim'}
          </Button>
        </Card>

        <div className="space-y-5">
          {selectedPolicy ? (
            <Card>
              <h2 className="text-sm font-semibold">Selected policy</h2>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-sand-400">Policy</dt>
                  <dd className="font-mono">{selectedPolicy.policyNumber}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-sand-400">Product</dt>
                  <dd>{selectedPolicy.productName}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-sand-400">Period</dt>
                  <dd>
                    {formatDate(selectedPolicy.effectiveFrom)} →{' '}
                    {formatDate(selectedPolicy.effectiveTo)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-sand-400">Premium</dt>
                  <dd className="font-mono">
                    {formatMoney(selectedPolicy.premiumTotal, selectedPolicy.currency)}
                  </dd>
                </div>
              </dl>
            </Card>
          ) : null}

          <Card>
            <h2 className="text-sm font-semibold">Eligibility rules</h2>
            <ul className="mt-3 space-y-2 text-xs leading-5 text-sand-400">
              <li>• The incident must fall inside the policy effective period.</li>
              <li>• The claim type must be covered by the product and not excluded.</li>
              <li>• The claimed amount cannot exceed the coverage limit.</li>
              <li>• Duplicate incidents on the same policy are rejected.</li>
              <li>• Missing evidence moves the claim to information requested.</li>
            </ul>
          </Card>
        </div>
      </form>
    </div>
  );
}
