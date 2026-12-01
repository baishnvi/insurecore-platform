'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney, formatDateTime, titleCase } from '@/lib/format';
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

export default function QuoteDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { token, hasRole } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<'approve' | 'decline' | 'refer'>('approve');
  const [reasons, setReasons] = useState('MANUAL_REVIEW_COMPLETE');
  const [notes, setNotes] = useState('');

  const quote = useQuery({
    queryKey: ['quote', id],
    queryFn: () => api.quotes.get(token!, id),
    enabled: Boolean(token && id),
  });

  const accept = useMutation({
    mutationFn: () => api.quotes.accept(token!, id),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['quotes'] });
      router.push(`/policies/${result.data.id}`);
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.message : 'The quote could not be accepted.'),
  });

  const underwrite = useMutation({
    mutationFn: () =>
      api.quotes.underwrite(token!, id, {
        decision: outcome,
        reasonCodes: reasons
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
        notes: notes || undefined,
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['quote', id] });
      await queryClient.invalidateQueries({ queryKey: ['quotes'] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.message : 'The decision could not be recorded.'),
  });

  if (quote.isLoading) return <Loading label="Loading quote…" />;
  if (!quote.data) {
    return <Alert title="Quote unavailable">It may not exist or you may not have access.</Alert>;
  }

  const detail = quote.data.data;
  const canAccept = detail.status === 'quoted';
  const canUnderwrite = ['referred', 'quoted'].includes(detail.status) && hasRole('underwriter');

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Quote"
        title={detail.quoteNumber}
        description={`${detail.productName} · ${detail.customerName ?? detail.customerEmail ?? ''}`}
        actions={
          <>
            <StatusBadge status={detail.status} />
            <Link
              href="/quotes"
              className="rounded-full border border-white/15 px-4 py-2 text-sm transition hover:bg-white/5"
            >
              Back to quotes
            </Link>
          </>
        }
      />

      {error ? <Alert title="Action failed">{error}</Alert> : null}

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-5">
          <Card>
            <h2 className="text-sm font-semibold">Quote summary</h2>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <KeyValue label="Customer">{detail.customerName ?? '—'}</KeyValue>
              <KeyValue label="Email">{detail.customerEmail ?? '—'}</KeyValue>
              <KeyValue label="Product">{detail.productName}</KeyValue>
              <KeyValue label="Product version">v{detail.productVersion ?? '—'}</KeyValue>
              <KeyValue label="Effective from">{formatDate(detail.effectiveFrom)}</KeyValue>
              <KeyValue label="Effective to">{formatDate(detail.effectiveTo)}</KeyValue>
              <KeyValue label="Valid until">{formatDateTime(detail.validUntil)}</KeyValue>
              <KeyValue label="Currency">USD</KeyValue>
            </dl>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Pricing breakdown</h2>
            <p className="mt-1 text-[11px] text-sand-400">
              Calculated by the pricing service from rule version {detail.ruleVersion ?? '—'}. Money
              is Decimal, never binary floating point.
            </p>
            <div className="mt-4 space-y-2">
              {(detail.pricingBreakdown ?? []).map((component) => (
                <div
                  key={component.code}
                  className="flex items-center justify-between rounded-lg border border-white/10 px-3 py-2 text-sm"
                >
                  <span className="text-sand-200">
                    {component.label ?? titleCase(component.code)}
                  </span>
                  <span className="font-mono text-xs">{formatMoney(component.amount)}</span>
                </div>
              ))}
              {(detail.pricingBreakdown ?? []).length === 0 ? (
                <p className="text-xs text-sand-400">No breakdown recorded.</p>
              ) : null}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
              <span className="text-sm font-medium">Total premium</span>
              <span className="font-mono text-lg font-semibold text-mint-300">
                {formatMoney(detail.premiumTotal)}
              </span>
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Coverages</h2>
            <div className="mt-3 divide-y divide-white/5">
              {(detail.coverages ?? []).map((coverage) => (
                <div key={coverage.code} className="flex items-center justify-between py-2 text-sm">
                  <div>
                    <p>{coverage.name}</p>
                    <p className="text-[10px] text-sand-400">
                      Limit {formatMoney(coverage.limit)} · Deductible{' '}
                      {formatMoney(coverage.deductible)}
                    </p>
                  </div>
                  <span className="font-mono text-xs">{formatMoney(coverage.premiumShare)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <h2 className="text-sm font-semibold">Risk snapshot</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              {Object.entries(detail.risk ?? {}).map(([key, value]) => (
                <KeyValue key={key} label={titleCase(key)}>
                  {String(value)}
                </KeyValue>
              ))}
            </dl>
            {(detail.decisionReasons ?? []).length > 0 ? (
              <div className="mt-4 border-t border-white/10 pt-3">
                <p className="text-[11px] uppercase tracking-wide text-sand-400">Decision reasons</p>
                <ul className="mt-2 space-y-1">
                  {(detail.decisionReasons ?? []).map((reason) => (
                    <li key={reason} className="font-mono text-[11px] text-amber-400">
                      {reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>

          {canAccept ? (
            <Card>
              <h2 className="text-sm font-semibold">Accept this quote</h2>
              <p className="mt-1 text-[11px] leading-5 text-sand-400">
                Acceptance issues one active policy with the premium and coverage snapshot pinned to
                this quote. Repeating the request safely returns the same policy.
              </p>
              {quote.data.data.status === 'quoted' && detail.decisionReasons?.includes('UNDERWRITING_REFERRAL_REQUIRED') ? (
                <p className="mt-3 text-[11px] text-amber-400">
                  Underwriting approval has been recorded; the quote is ready to accept.
                </p>
              ) : null}
              <Button
                type="button"
                className="mt-4 w-full"
                disabled={accept.isPending}
                onClick={() => {
                  setError(null);
                  accept.mutate();
                }}
              >
                {accept.isPending ? 'Issuing policy…' : 'Accept and issue policy'}
              </Button>
            </Card>
          ) : null}

          {canUnderwrite ? (
            <Card>
              <h2 className="text-sm font-semibold">Underwriting decision</h2>
              <p className="mt-1 text-[11px] text-sand-400">
                Decisions are recorded against the current rule version and cannot be replayed.
              </p>
              <div className="mt-4 space-y-3">
                <Field label="Decision" htmlFor="decision">
                  <select
                    id="decision"
                    className={inputClass}
                    value={outcome}
                    onChange={(event) =>
                      setOutcome(event.target.value as 'approve' | 'decline' | 'refer')
                    }
                  >
                    <option value="approve">Approve</option>
                    <option value="refer">Refer for more information</option>
                    <option value="decline">Decline</option>
                  </select>
                </Field>
                <Field label="Reason codes" htmlFor="reasons" hint="Comma separated.">
                  <input
                    id="reasons"
                    className={inputClass}
                    value={reasons}
                    onChange={(event) => setReasons(event.target.value)}
                  />
                </Field>
                <Field label="Notes" htmlFor="notes">
                  <textarea
                    id="notes"
                    rows={3}
                    className={inputClass}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  className="w-full"
                  variant="secondary"
                  disabled={underwrite.isPending}
                  onClick={() => {
                    setError(null);
                    underwrite.mutate();
                  }}
                >
                  {underwrite.isPending ? 'Recording…' : 'Record decision'}
                </Button>
              </div>
            </Card>
          ) : null}

          {!canAccept && !canUnderwrite ? (
            <Card>
              <h2 className="text-sm font-semibold">Next step</h2>
              <p className="mt-2 text-xs leading-5 text-sand-400">
                {detail.status === 'accepted'
                  ? 'This quote has been accepted. Open the linked policy from the policies list.'
                  : detail.status === 'referred'
                    ? 'An underwriter must review this quote before it can be accepted.'
                    : 'No further action is available for this quote in its current state.'}
              </p>
              {detail.status === 'accepted' ? (
                <Link
                  href="/policies"
                  className="mt-3 inline-block text-xs text-mint-300 hover:underline"
                >
                  View policies
                </Link>
              ) : null}
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
