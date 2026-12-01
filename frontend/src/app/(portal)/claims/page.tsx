'use client';

import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney } from '@/lib/format';
import {
  EmptyState,
  Loading,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Th,
  inputClass,
} from '@/components/ui';

const statuses = [
  '',
  'submitted',
  'information_requested',
  'under_review',
  'approved',
  'partially_approved',
  'rejected',
  'appealed',
  'settled',
  'withdrawn',
];

function ClaimsList() {
  const { token } = useAuth();
  const searchParams = useSearchParams();
  const assigned = searchParams.get('assigned') === 'me';
  const [status, setStatus] = useState('');
  const claims = useQuery({
    queryKey: ['claims', status, assigned],
    queryFn: () =>
      api.claims.list(token!, {
        status: status || undefined,
        assignedToMe: assigned || undefined,
        pageSize: 25,
      }),
    enabled: Boolean(token),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Claims"
        title={assigned ? 'My assigned claims' : 'Claims register'}
        description="Intake, evidence, completeness, decisions and appeals. Eligibility and coverage are checked by the API on every transition."
        actions={
          <Link
            href="/claims/new"
            className="rounded-full bg-mint-400 px-4 py-2 text-sm font-semibold text-ink-950 transition hover:bg-mint-300"
          >
            Report a claim
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs text-sand-400" htmlFor="status">
          Status
        </label>
        <select
          id="status"
          className={`${inputClass} max-w-56`}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          {statuses.map((value) => (
            <option key={value} value={value}>
              {value === '' ? 'All statuses' : value.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <Link
          href={assigned ? '/claims' : '/claims?assigned=me'}
          className="rounded-full border border-white/15 px-3 py-1.5 text-xs transition hover:bg-white/5"
        >
          {assigned ? 'Show all claims' : 'My assigned claims'}
        </Link>
        {claims.data ? (
          <p className="text-xs text-sand-400">
            {claims.data.meta.total} claim{claims.data.meta.total === 1 ? '' : 's'}
          </p>
        ) : null}
      </div>

      {claims.isLoading ? <Loading label="Loading claims…" /> : null}

      {claims.data && claims.data.items.length === 0 ? (
        <EmptyState
          title="No claims in this view"
          description="Claims you are allowed to see appear here. Record-scope authorization is applied server-side."
        />
      ) : null}

      {claims.data && claims.data.items.length > 0 ? (
        <Table>
          <thead>
            <tr>
              <Th>Claim</Th>
              <Th>Claimant</Th>
              <Th>Policy</Th>
              <Th>Incident</Th>
              <Th>Claimed</Th>
              <Th>Approved</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {claims.data.items.map((claim) => (
              <tr key={claim.id} className="hover:bg-white/[0.02]">
                <Td>
                  <Link href={`/claims/${claim.id}`} className="font-mono text-xs text-mint-300">
                    {claim.claimNumber}
                  </Link>
                  <p className="text-[10px] text-sand-400">{claim.claimType}</p>
                </Td>
                <Td>{claim.claimantName ?? '—'}</Td>
                <Td className="font-mono text-[11px]">{claim.policyNumber}</Td>
                <Td className="whitespace-nowrap text-xs">{formatDate(claim.incidentAt)}</Td>
                <Td className="whitespace-nowrap font-mono text-xs">
                  {formatMoney(claim.claimedAmount, claim.currency)}
                </Td>
                <Td className="whitespace-nowrap font-mono text-xs">
                  {formatMoney(claim.approvedAmount, claim.currency)}
                </Td>
                <Td>
                  <StatusBadge status={claim.status} />
                </Td>
                <Td>
                  <Link href={`/claims/${claim.id}`} className="text-xs text-mint-300 hover:underline">
                    Open
                  </Link>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : null}
    </div>
  );
}

export default function ClaimsPage() {
  return (
    <Suspense fallback={<Loading label="Loading claims…" />}>
      <ClaimsList />
    </Suspense>
  );
}
