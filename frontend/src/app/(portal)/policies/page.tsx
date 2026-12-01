'use client';

import Link from 'next/link';
import { useState } from 'react';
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

export default function PoliciesPage() {
  const { token } = useAuth();
  const [status, setStatus] = useState('');
  const policies = useQuery({
    queryKey: ['policies', status],
    queryFn: () => api.policies.list(token!, { status: status || undefined, pageSize: 20 }),
    enabled: Boolean(token),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Policies"
        title="Policy book"
        description="Active, expired and cancelled policies with their version history. Endorsements and renewals require an idempotency key and preserve the premium snapshot."
      />

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs text-sand-400" htmlFor="status">
          Status
        </label>
        <select
          id="status"
          className={`${inputClass} max-w-48`}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="expired">Expired</option>
          <option value="cancelled">Cancelled</option>
        </select>
        {policies.data ? (
          <p className="text-xs text-sand-400">
            {policies.data.meta.total} polic{policies.data.meta.total === 1 ? 'y' : 'ies'}
          </p>
        ) : null}
      </div>

      {policies.isLoading ? <Loading label="Loading policies…" /> : null}

      {policies.data && policies.data.items.length === 0 ? (
        <EmptyState title="No policies in this view" description="Accept a quote to issue a policy." />
      ) : null}

      {policies.data && policies.data.items.length > 0 ? (
        <Table>
          <thead>
            <tr>
              <Th>Policy</Th>
              <Th>Customer</Th>
              <Th>Product</Th>
              <Th>Premium</Th>
              <Th>Period</Th>
              <Th>Version</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {policies.data.items.map((policy) => (
              <tr key={policy.id} className="hover:bg-white/[0.02]">
                <Td>
                  <Link href={`/policies/${policy.id}`} className="font-mono text-xs text-mint-300">
                    {policy.policyNumber}
                  </Link>
                </Td>
                <Td>{policy.customerName ?? '—'}</Td>
                <Td>{policy.productName}</Td>
                <Td className="whitespace-nowrap font-mono text-xs">
                  {formatMoney(policy.premiumTotal, policy.currency)}
                </Td>
                <Td className="whitespace-nowrap text-xs">
                  {formatDate(policy.effectiveFrom)} → {formatDate(policy.effectiveTo)}
                </Td>
                <Td className="font-mono text-xs">v{policy.currentVersion}</Td>
                <Td>
                  <StatusBadge status={policy.status} />
                </Td>
                <Td>
                  <Link href={`/policies/${policy.id}`} className="text-xs text-mint-300 hover:underline">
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
