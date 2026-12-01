'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadDocument } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  idempotencyKey,
  titleCase,
} from '@/lib/format';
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

const reasonOptions = [
  'COVERED_COLLISION',
  'COVERED_FIRE',
  'COVERED_THEFT',
  'COVERED_FLOOD',
  'DEDUCTIBLE_APPLIED',
  'EXCLUSION_APPLIED',
  'INSUFFICIENT_EVIDENCE',
  'OUTSIDE_POLICY_PERIOD',
  'POLICY_NOT_ACTIVE',
];

export default function ClaimDetailPage() {
  const { id } = useParams<{ id: string }>();
  const auth = useAuth();
  const { token, user, hasRole } = auth;
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [documentType, setDocumentType] = useState('invoice');
  const [decision, setDecision] = useState<'approved' | 'partially_approved' | 'rejected'>('approved');
  const [approvedAmount, setApprovedAmount] = useState('');
  const [reasonCodes, setReasonCodes] = useState<string[]>(['COVERED_COLLISION']);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [appealGrounds, setAppealGrounds] = useState('');
  const [appealOutcome, setAppealOutcome] = useState<'upheld' | 'overturned'>('overturned');
  const [appealNotes, setAppealNotes] = useState('');

  const claimQuery = useQuery({
    queryKey: ['claim', id],
    queryFn: () => api.claims.get(token!, id),
    enabled: Boolean(token && id),
  });

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['claim', id] });
    await queryClient.invalidateQueries({ queryKey: ['claims'] });
    await queryClient.invalidateQueries({ queryKey: ['settlements'] });
  };

  const onError = (err: unknown, fallback: string) =>
    setError(err instanceof ApiError ? err.message : fallback);
  const onSuccess = (message: string) => {
    setError(null);
    setNotice(message);
    void refresh();
  };

  const upload = useMutation({
    mutationFn: () => {
      if (!file) throw new ApiError('FILE_REQUIRED', 'Choose a file first', 0);
      return api.claims.upload(token!, id, file, documentType);
    },
    onSuccess: () => {
      setFile(null);
      onSuccess('Evidence uploaded. It is scanned before completeness is assessed.');
    },
    onError: (err) => onError(err, 'The evidence could not be uploaded.'),
  });

  const completeness = useMutation({
    mutationFn: () => api.claims.requestCompleteness(token!, id),
    onSuccess: () => onSuccess('Completeness check completed.'),
    onError: (err) => onError(err, 'The completeness check could not run.'),
  });

  const assign = useMutation({
    mutationFn: () => api.claims.assign(token!, id),
    onSuccess: () => onSuccess('Claim assigned to you for review.'),
    onError: (err) => onError(err, 'The claim could not be assigned.'),
  });

  const decide = useMutation({
    mutationFn: () =>
      api.claims.decide(token!, id, {
        decision,
        approvedAmount:
          decision === 'partially_approved' ? approvedAmount : decision === 'rejected' ? undefined : undefined,
        reasonCodes,
        notes: decisionNotes || undefined,
      }),
    onSuccess: () => onSuccess('Decision recorded. The claim state and decision trail were updated.'),
    onError: (err) => onError(err, 'The decision could not be recorded.'),
  });

  const appeal = useMutation({
    mutationFn: () => api.claims.appeal(token!, id, appealGrounds),
    onSuccess: () => {
      setAppealGrounds('');
      onSuccess('Appeal submitted for independent review.');
    },
    onError: (err) => onError(err, 'The appeal could not be submitted.'),
  });

  const decideAppeal = useMutation({
    mutationFn: () => {
      const current = claimQuery.data?.data.appeals?.[0];
      if (!current) throw new ApiError('APPEAL_REQUIRED', 'No appeal is open', 0);
      return api.claims.decideAppeal(token!, current.id, {
        outcome: appealOutcome,
        notes: appealNotes || undefined,
      });
    },
    onSuccess: () => onSuccess('Appeal decision recorded by an independent reviewer.'),
    onError: (err) => onError(err, 'The appeal decision could not be recorded.'),
  });

  const settle = useMutation({
    mutationFn: () => api.claims.createSettlement(token!, id, idempotencyKey('settlement')),
    onSuccess: () => onSuccess('Settlement created for the approved amount.'),
    onError: (err) => onError(err, 'The settlement could not be created.'),
  });

  const pay = useMutation({
    mutationFn: (settlementId: string) =>
      api.claims.paySettlement(token!, id, settlementId, idempotencyKey('payout')),
    onSuccess: () => onSuccess('Payout succeeded. The claim is settled.'),
    onError: (err) => onError(err, 'The payout could not be completed.'),
  });

  if (claimQuery.isLoading) return <Loading label="Loading claim…" />;
  if (!claimQuery.data) {
    return <Alert title="Claim unavailable">It may not exist or you may not have access.</Alert>;
  }

  const claim = claimQuery.data.data;
  const settlement = claim.settlement as Record<string, unknown> | null | undefined;
  const canAppeal =
    user?.id === claim.claimantId &&
    claim.status === 'rejected' &&
    !claim.appeals?.some((item) => item.decisionId === claim.currentDecisionId);
  const canReview = hasRole('claims_officer') && claim.status === 'under_review';
  const canAssign =
    hasRole('claims_officer') &&
    ['submitted', 'information_requested', 'under_review'].includes(claim.status) &&
    claim.assignedTo !== user?.id;
  const openAppeal = claim.appeals?.find((item) => item.status === 'open');
  const canDecideAppeal = hasRole('admin') || (hasRole('claims_officer') && Boolean(openAppeal));
  const canSettle =
    hasRole('finance_officer') &&
    ['approved', 'partially_approved'].includes(claim.status) &&
    !settlement;
  const canPay =
    hasRole('finance_officer') &&
    settlement &&
    ['pending', 'processing', 'failed'].includes(String(settlement.status));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Claim"
        title={claim.claimNumber}
        description={`${claim.claimType} · ${claim.policyNumber} · ${claim.claimantName ?? ''}`}
        actions={
          <>
            <StatusBadge status={claim.status} />
            <Link
              href="/claims"
              className="rounded-full border border-white/15 px-4 py-2 text-sm transition hover:bg-white/5"
            >
              Back to claims
            </Link>
          </>
        }
      />

      {error ? <Alert title="Action failed">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-5">
          <Card>
            <h2 className="text-sm font-semibold">Claim summary</h2>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <KeyValue label="Policy">{claim.policyNumber}</KeyValue>
              <KeyValue label="Claimant">{claim.claimantName ?? '—'}</KeyValue>
              <KeyValue label="Incident date">{formatDate(claim.incidentAt)}</KeyValue>
              <KeyValue label="Reported">{formatDateTime(claim.reportedAt)}</KeyValue>
              <KeyValue label="Claim type">{titleCase(claim.claimType)}</KeyValue>
              <KeyValue label="Claimed amount">
                {formatMoney(claim.claimedAmount, claim.currency)}
              </KeyValue>
              <KeyValue label="Approved amount">
                {formatMoney(claim.approvedAmount, claim.currency)}
              </KeyValue>
              <KeyValue label="Current version">v{claim.version}</KeyValue>
              <KeyValue label="Assigned to">{claim.assignedTo ? 'Assigned' : 'Unassigned'}</KeyValue>
              <KeyValue label="Policy period">
                {formatDate(claim.policy?.effectiveFrom)} → {formatDate(claim.policy?.effectiveTo)}
              </KeyValue>
            </dl>
            <p className="mt-4 rounded-xl border border-white/10 bg-ink-950/50 p-3 text-sm leading-6 text-sand-200">
              {claim.description}
            </p>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Decision trail</h2>
            <p className="mt-1 text-[11px] text-sand-400">
              A claim can only have one live decision per version. Superseded decisions remain visible.
            </p>
            <div className="mt-3 space-y-2">
              {claim.decisions.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-white/10 p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={entry.decision} />
                      <span className="font-mono text-[10px] text-sand-400">v{entry.version}</span>
                    </div>
                    <span className="text-[10px] text-sand-400">
                      {entry.decidedByName ?? entry.decidedBy ?? '—'} ·{' '}
                      {formatDateTime(entry.decidedAt)}
                    </span>
                  </div>
                  <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                    <p>
                      Approved: <span className="font-mono">{formatMoney(entry.approvedAmount)}</span>
                    </p>
                    <p>
                      Deductible:{' '}
                      <span className="font-mono">{formatMoney(entry.deductibleApplied)}</span>
                    </p>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {entry.reasonCodes.map((code) => (
                      <span
                        key={code}
                        className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-sand-300"
                      >
                        {code}
                      </span>
                    ))}
                  </div>
                  {entry.notes ? (
                    <p className="mt-2 text-xs text-sand-400">{entry.notes}</p>
                  ) : null}
                  {entry.supersededBy ? (
                    <p className="mt-2 text-[10px] text-amber-400">Superseded by a later decision.</p>
                  ) : null}
                </div>
              ))}
              {claim.decisions.length === 0 ? (
                <p className="text-xs text-sand-400">No decision has been recorded yet.</p>
              ) : null}
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Evidence</h2>
            <p className="mt-1 text-[11px] text-sand-400">
              Files are hashed, scanned and access-logged. Downloading requires authorization.
            </p>
            <div className="mt-3 space-y-2">
              {claim.documents.map((document) => (
                <div
                  key={document.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2"
                >
                  <div>
                    <p className="text-sm">{document.originalName}</p>
                    <p className="text-[10px] text-sand-400">
                      {titleCase(document.documentType)} · {document.mimeType} ·{' '}
                      {document.sizeBytes} bytes
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={document.scanStatus} />
                    <button
                      type="button"
                      onClick={() => {
                        void downloadDocument(token!, document.id, document.originalName).catch(
                          (err) => onError(err, 'The document could not be downloaded.'),
                        );
                      }}
                      className="text-[11px] text-mint-300 hover:underline"
                    >
                      Download
                    </button>
                  </div>
                </div>
              ))}
              {claim.documents.length === 0 ? (
                <p className="text-xs text-sand-400">No evidence uploaded.</p>
              ) : null}
            </div>

            {['submitted', 'information_requested', 'under_review'].includes(claim.status) ? (
              <div className="mt-4 grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <Field label="Document type" htmlFor="documentType">
                  <select
                    id="documentType"
                    className={inputClass}
                    value={documentType}
                    onChange={(event) => setDocumentType(event.target.value)}
                  >
                    {['identity', 'policy', 'invoice', 'police_report', 'photo', 'medical', 'other'].map(
                      (type) => (
                        <option key={type} value={type}>
                          {titleCase(type)}
                        </option>
                      ),
                    )}
                  </select>
                </Field>
                <Field label="Evidence file" htmlFor="file">
                  <input
                    id="file"
                    type="file"
                    className={inputClass}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  />
                </Field>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!file || upload.isPending}
                  onClick={() => {
                    setError(null);
                    upload.mutate();
                  }}
                >
                  Upload
                </Button>
              </div>
            ) : null}

            {['submitted', 'information_requested'].includes(claim.status) ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-3"
                disabled={completeness.isPending}
                onClick={() => {
                  setError(null);
                  completeness.mutate();
                }}
              >
                Re-run completeness check
              </Button>
            ) : null}
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Timeline</h2>
            <ol className="mt-3 space-y-2">
              {claim.events.map((event) => (
                <li key={event.id} className="flex gap-3 text-xs">
                  <span className="mt-1 size-2 shrink-0 rounded-full bg-mint-400/70" aria-hidden="true" />
                  <div>
                    <p className="text-sand-200">
                      {titleCase(event.type)}
                      {event.fromStatus || event.toStatus ? (
                        <span className="text-sand-400">
                          {' '}
                          {event.fromStatus ?? '—'} → {event.toStatus ?? '—'}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-[10px] text-sand-400">{formatDateTime(event.createdAt)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-5">
          {canAssign ? (
            <Card>
              <h2 className="text-sm font-semibold">Intake</h2>
              <p className="mt-1 text-[11px] text-sand-400">
                Assign this claim to yourself to begin review.
              </p>
              <Button
                type="button"
                variant="secondary"
                className="mt-3 w-full"
                disabled={assign.isPending}
                onClick={() => {
                  setError(null);
                  assign.mutate();
                }}
              >
                {assign.isPending ? 'Assigning…' : 'Assign to me'}
              </Button>
            </Card>
          ) : null}

          {canReview ? (
            <Card>
              <h2 className="text-sm font-semibold">Record a decision</h2>
              <p className="mt-1 text-[11px] text-sand-400">
                Deductibles, exclusions and limits were already validated at intake.
              </p>
              <div className="mt-4 space-y-3">
                <Field label="Decision" htmlFor="decision">
                  <select
                    id="decision"
                    className={inputClass}
                    value={decision}
                    onChange={(event) =>
                      setDecision(
                        event.target.value as 'approved' | 'partially_approved' | 'rejected',
                      )
                    }
                  >
                    <option value="approved">Approve</option>
                    <option value="partially_approved">Partially approve</option>
                    <option value="rejected">Reject</option>
                  </select>
                </Field>
                {decision === 'partially_approved' ? (
                  <Field label="Approved amount" htmlFor="approvedAmount">
                    <input
                      id="approvedAmount"
                      className={inputClass}
                      inputMode="decimal"
                      value={approvedAmount}
                      onChange={(event) => setApprovedAmount(event.target.value)}
                    />
                  </Field>
                ) : null}
                <fieldset>
                  <legend className="mb-1.5 text-xs font-medium text-sand-200">Reason codes</legend>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-white/10 p-2">
                    {reasonOptions.map((code) => (
                      <label key={code} className="flex items-center gap-2 text-[11px]">
                        <input
                          type="checkbox"
                          className="accent-mint-400"
                          checked={reasonCodes.includes(code)}
                          onChange={(event) =>
                            setReasonCodes((current) =>
                              event.target.checked
                                ? [...current, code]
                                : current.filter((item) => item !== code),
                            )
                          }
                        />
                        <span className="font-mono text-sand-300">{code}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <Field label="Notes" htmlFor="decisionNotes">
                  <textarea
                    id="decisionNotes"
                    rows={3}
                    className={inputClass}
                    value={decisionNotes}
                    onChange={(event) => setDecisionNotes(event.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  className="w-full"
                  disabled={decide.isPending}
                  onClick={() => {
                    setError(null);
                    decide.mutate();
                  }}
                >
                  {decide.isPending ? 'Recording…' : 'Record decision'}
                </Button>
              </div>
            </Card>
          ) : null}

          {canAppeal ? (
            <Card>
              <h2 className="text-sm font-semibold">Appeal this decision</h2>
              <p className="mt-1 text-[11px] text-sand-400">
                Appeals are accepted for 14 days. The original decision maker cannot review the
                appeal.
              </p>
              <div className="mt-3 space-y-3">
                <Field label="Grounds" htmlFor="appealGrounds">
                  <textarea
                    id="appealGrounds"
                    rows={4}
                    className={inputClass}
                    value={appealGrounds}
                    onChange={(event) => setAppealGrounds(event.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  disabled={appeal.isPending || appealGrounds.trim().length < 10}
                  onClick={() => {
                    setError(null);
                    appeal.mutate();
                  }}
                >
                  {appeal.isPending ? 'Submitting…' : 'Submit appeal'}
                </Button>
              </div>
            </Card>
          ) : null}

          {openAppeal && canDecideAppeal ? (
            <Card>
              <h2 className="text-sm font-semibold">Decide appeal</h2>
              <p className="mt-1 text-[11px] text-sand-400">
                Appeal status: {titleCase(openAppeal.status)}
              </p>
              <div className="mt-3 space-y-3">
                <Field label="Outcome" htmlFor="appealOutcome">
                  <select
                    id="appealOutcome"
                    className={inputClass}
                    value={appealOutcome}
                    onChange={(event) =>
                      setAppealOutcome(event.target.value as 'upheld' | 'overturned')
                    }
                  >
                    <option value="overturned">Overturn (return to review)</option>
                    <option value="upheld">Uphold the original decision</option>
                  </select>
                </Field>
                <Field label="Notes" htmlFor="appealNotes">
                  <textarea
                    id="appealNotes"
                    rows={3}
                    className={inputClass}
                    value={appealNotes}
                    onChange={(event) => setAppealNotes(event.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  disabled={decideAppeal.isPending}
                  onClick={() => {
                    setError(null);
                    decideAppeal.mutate();
                  }}
                >
                  {decideAppeal.isPending ? 'Recording…' : 'Record appeal decision'}
                </Button>
              </div>
            </Card>
          ) : null}

          {settlement ? (
            <Card>
              <h2 className="text-sm font-semibold">Settlement</h2>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-sand-400">Amount</dt>
                  <dd className="font-mono">{formatMoney(String(settlement.amount))}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-sand-400">Status</dt>
                  <dd>
                    <StatusBadge status={String(settlement.status)} />
                  </dd>
                </div>
                {settlement.providerRef ? (
                  <div className="flex justify-between gap-3">
                    <dt className="text-sand-400">Provider ref</dt>
                    <dd className="truncate font-mono">{String(settlement.providerRef)}</dd>
                  </div>
                ) : null}
                {settlement.failureCode ? (
                  <div className="flex justify-between">
                    <dt className="text-sand-400">Failure</dt>
                    <dd className="text-rose-300">{String(settlement.failureCode)}</dd>
                  </div>
                ) : null}
              </dl>
              {canPay ? (
                <Button
                  type="button"
                  className="mt-3 w-full"
                  disabled={pay.isPending}
                  onClick={() => {
                    setError(null);
                    pay.mutate(String(settlement.id));
                  }}
                >
                  {pay.isPending ? 'Paying…' : 'Execute payout'}
                </Button>
              ) : null}
            </Card>
          ) : null}

          {canSettle ? (
            <Card>
              <h2 className="text-sm font-semibold">Create settlement</h2>
              <p className="mt-1 text-[11px] leading-5 text-sand-400">
                The settlement amount must equal the approved amount of{' '}
                {formatMoney(claim.approvedAmount, claim.currency)}. One settlement per claim.
              </p>
              <Button
                type="button"
                className="mt-3 w-full"
                disabled={settle.isPending}
                onClick={() => {
                  setError(null);
                  settle.mutate();
                }}
              >
                {settle.isPending ? 'Creating…' : 'Create settlement'}
              </Button>
            </Card>
          ) : null}

          <Card>
            <h2 className="text-sm font-semibold">Appeals</h2>
            <div className="mt-3 space-y-2">
              {(claim.appeals ?? []).map((item) => (
                <div key={item.id} className="rounded-xl border border-white/10 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge status={item.status} />
                    <span className="text-[10px] text-sand-400">
                      {formatDateTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="mt-2 text-sand-300">{item.grounds}</p>
                </div>
              ))}
              {(claim.appeals ?? []).length === 0 ? (
                <p className="text-xs text-sand-400">No appeals recorded.</p>
              ) : null}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
