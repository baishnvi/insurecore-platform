'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { formatDate, formatDateTime, formatMoney, idempotencyKey, isoDate, titleCase } from '@/lib/format';
import {
  Alert,
  Button,
  Card,
  Field,
  KeyValue,
  Loading,
  PageHeader,
  StatusBadge,
  inputClass,
} from '@/components/ui';

export default function PolicyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { token, hasRole } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [endorsementType, setEndorsementType] = useState<
    'coverage_change' | 'address_change' | 'party_change'
  >('coverage_change');
  const [effectiveDate, setEffectiveDate] = useState(isoDate(0));
  const [coverageCode, setCoverageCode] = useState('theft');
  const [newLimit, setNewLimit] = useState('20000.00');
  const [detailValue, setDetailValue] = useState('');

  const policy = useQuery({
    queryKey: ['policy', id],
    queryFn: () => api.policies.get(token!, id),
    enabled: Boolean(token && id),
  });

  const endorse = useMutation({
    mutationFn: () =>
      api.policies.endorse(token!, id, idempotencyKey('endorse'), {
        type: endorsementType,
        effectiveDate,
        details:
          endorsementType === 'coverage_change'
            ? { coverageCode, newLimit }
            : endorsementType === 'address_change'
              ? { address: detailValue }
              : { fullName: detailValue },
      }),
    onSuccess: async () => {
      setError(null);
      setNotice('Endorsement applied and a new policy version was created.');
      await queryClient.invalidateQueries({ queryKey: ['policy', id] });
      await queryClient.invalidateQueries({ queryKey: ['policies'] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.message : 'The endorsement could not be applied.'),
  });

  const renew = useMutation({
    mutationFn: () => api.policies.renew(token!, id, idempotencyKey('renew')),
    onSuccess: async (result) => {
      setError(null);
      setNotice(`Renewed as ${result.data.policy.policyNumber}.`);
      await queryClient.invalidateQueries({ queryKey: ['policies'] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.message : 'The policy could not be renewed.'),
  });

  if (policy.isLoading) return <Loading label="Loading policy…" />;
  if (!policy.data) {
    return <Alert title="Policy unavailable">It may not exist or you may not have access.</Alert>;
  }

  const detail = policy.data.data;
  const canManage = detail.status === 'active' && hasRole('agent', 'admin', 'policyholder', 'underwriter');
  const canRenew = ['active', 'expired'].includes(detail.status);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Policy"
        title={detail.policyNumber}
        description={`${detail.productName} · ${detail.customerName ?? ''}`}
        actions={
          <>
            <StatusBadge status={detail.status} />
            <Link
              href="/policies"
              className="rounded-full border border-white/15 px-4 py-2 text-sm transition hover:bg-white/5"
            >
              Back to policies
            </Link>
          </>
        }
      />

      {error ? <Alert title="Action failed">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-5">
          <Card>
            <h2 className="text-sm font-semibold">Policy summary</h2>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <KeyValue label="Customer">{detail.customerName ?? '—'}</KeyValue>
              <KeyValue label="Email">{detail.customerEmail ?? '—'}</KeyValue>
              <KeyValue label="Product">{detail.productName}</KeyValue>
              <KeyValue label="Current version">v{detail.currentVersion}</KeyValue>
              <KeyValue label="Effective from">{formatDate(detail.effectiveFrom)}</KeyValue>
              <KeyValue label="Effective to">{formatDate(detail.effectiveTo)}</KeyValue>
              <KeyValue label="Premium">{formatMoney(detail.premiumTotal, detail.currency)}</KeyValue>
              <KeyValue label="Currency">{detail.currency}</KeyValue>
            </dl>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Premium components</h2>
            <div className="mt-3 divide-y divide-white/5">
              {(detail.premiumComponents ?? []).map((component) => (
                <div
                  key={component.code}
                  className="flex items-center justify-between py-2 text-sm"
                >
                  <span>{titleCase(component.code)}</span>
                  <span className="font-mono text-xs">{formatMoney(component.amount)}</span>
                </div>
              ))}
              {(detail.premiumComponents ?? []).length === 0 ? (
                <p className="py-2 text-xs text-sand-400">No components recorded.</p>
              ) : null}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-3">
              <span className="text-sm font-medium">Total</span>
              <span className="font-mono text-lg font-semibold text-mint-300">
                {formatMoney(detail.premiumTotal, detail.currency)}
              </span>
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Version history</h2>
            <div className="mt-3 space-y-2">
              {(detail.versions ?? []).map((version) => (
                <div
                  key={version.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm"
                >
                  <div>
                    <p className="font-medium">Version {version.version}</p>
                    <p className="text-[10px] text-sand-400">
                      {formatDate(version.effectiveFrom)} → {formatDate(version.effectiveTo)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-xs">{formatMoney(version.premiumTotal)}</p>
                    <p className="text-[10px] text-sand-400">{formatDateTime(version.createdAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {((detail.endorsements ?? []).length > 0 || (detail.renewals ?? []).length > 0) ? (
            <Card>
              <h2 className="text-sm font-semibold">Changes</h2>
              <div className="mt-3 space-y-2 text-xs text-sand-400">
                {(detail.endorsements ?? []).map((endorsement) => (
                  <div key={String(endorsement.id)} className="rounded-lg border border-white/10 p-3">
                    <p className="text-sand-200">
                      {titleCase(String(endorsement.type ?? 'endorsement'))} · effective{' '}
                      {formatDate(String(endorsement.effective_date ?? endorsement.effectiveDate ?? ''))}
                    </p>
                    <p className="mt-1 font-mono">
                      Delta {formatMoney(String(endorsement.delta_premium ?? endorsement.deltaPremium ?? ''))}
                    </p>
                  </div>
                ))}
                {(detail.renewals ?? []).map((renewal) => (
                  <div key={String(renewal.id)} className="rounded-lg border border-white/10 p-3">
                    <p className="text-sand-200">
                      Renewal · effective{' '}
                      {formatDate(String(renewal.renewal_date ?? renewal.renewalDate ?? ''))}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>

        <div className="space-y-5">
          <Card>
            <h2 className="text-sm font-semibold">Insured parties</h2>
            <div className="mt-3 space-y-2">
              {(detail.insuredParties ?? []).map((party) => (
                <div key={party.id} className="rounded-lg border border-white/10 px-3 py-2 text-sm">
                  <p>{party.fullName}</p>
                  <p className="text-[10px] text-sand-400">
                    {party.relationship}
                    {party.dateOfBirth ? ` · born ${formatDate(party.dateOfBirth)}` : ''}
                  </p>
                </div>
              ))}
              {(detail.insuredParties ?? []).length === 0 ? (
                <p className="text-xs text-sand-400">No insured parties recorded.</p>
              ) : null}
            </div>
          </Card>

          {canManage ? (
            <Card>
              <h2 className="text-sm font-semibold">Apply an endorsement</h2>
              <p className="mt-1 text-[11px] text-sand-400">
                Each submission carries a new idempotency key. A retry with the same key returns the
                same endorsement.
              </p>
              <div className="mt-4 space-y-3">
                <Field label="Type" htmlFor="endorsementType">
                  <select
                    id="endorsementType"
                    className={inputClass}
                    value={endorsementType}
                    onChange={(event) =>
                      setEndorsementType(
                        event.target.value as 'coverage_change' | 'address_change' | 'party_change',
                      )
                    }
                  >
                    <option value="coverage_change">Coverage change</option>
                    <option value="address_change">Address change</option>
                    <option value="party_change">Party change</option>
                  </select>
                </Field>
                <Field label="Effective date" htmlFor="effectiveDate">
                  <input
                    id="effectiveDate"
                    type="date"
                    className={inputClass}
                    value={effectiveDate}
                    min={detail.effectiveFrom}
                    max={detail.effectiveTo}
                    onChange={(event) => setEffectiveDate(event.target.value)}
                  />
                </Field>
                {endorsementType === 'coverage_change' ? (
                  <>
                    <Field label="Coverage code" htmlFor="coverageCode">
                      <input
                        id="coverageCode"
                        className={inputClass}
                        value={coverageCode}
                        onChange={(event) => setCoverageCode(event.target.value)}
                      />
                    </Field>
                    <Field label="New limit" htmlFor="newLimit">
                      <input
                        id="newLimit"
                        className={inputClass}
                        value={newLimit}
                        onChange={(event) => setNewLimit(event.target.value)}
                      />
                    </Field>
                  </>
                ) : (
                  <Field
                    label={endorsementType === 'address_change' ? 'New address' : 'New party name'}
                    htmlFor="detailValue"
                  >
                    <input
                      id="detailValue"
                      className={inputClass}
                      value={detailValue}
                      onChange={(event) => setDetailValue(event.target.value)}
                    />
                  </Field>
                )}
                <Button
                  type="button"
                  className="w-full"
                  variant="secondary"
                  disabled={endorse.isPending}
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    endorse.mutate();
                  }}
                >
                  {endorse.isPending ? 'Applying…' : 'Apply endorsement'}
                </Button>
              </div>
            </Card>
          ) : null}

          {canRenew ? (
            <Card>
              <h2 className="text-sm font-semibold">Renew policy</h2>
              <p className="mt-1 text-[11px] leading-5 text-sand-400">
                Renewal is available within 90 days of expiry and creates a new linked policy without
                mutating the original.
              </p>
              <Button
                type="button"
                className="mt-4 w-full"
                disabled={renew.isPending}
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  renew.mutate();
                }}
              >
                {renew.isPending ? 'Renewing…' : 'Renew policy'}
              </Button>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
