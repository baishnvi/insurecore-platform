'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { formatDateTime, formatMoney, idempotencyKey } from '@/lib/format';
import {
  Alert,
  Button,
  Loading,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Th,
  inputClass,
} from '@/components/ui';

export default function FinancePage() {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const settlements = useQuery({
    queryKey: ['settlements', status],
    queryFn: () => api.settlements.list(token!, { status: status || undefined, pageSize: 25 }),
    enabled: Boolean(token),
  });

  const pay = useMutation({
    mutationFn: (input: { claimId: string; settlementId: string }) =>
      api.claims.paySettlement(
        token!,
        input.claimId,
        input.settlementId,
        idempotencyKey('payout'),
      ),
    onSuccess: async () => {
      setError(null);
      setNotice('Payout succeeded. The claim is settled.');
      await queryClient.invalidateQueries({ queryKey: ['settlements'] });
      await queryClient.invalidateQueries({ queryKey: ['claims'] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.message : 'The payout could not be completed.'),
  });

  const totals = settlements.data?.items.reduce(
    (accumulator, settlement) => {
      if (settlement.status === 'paid') accumulator.paid += Number(settlement.amount);
      if (settlement.status === 'pending' || settlement.status === 'processing') {
        accumulator.outstanding += Number(settlement.amount);
      }
      return accumulator;
    },
    { paid: 0, outstanding: 0 },
  ) ?? { paid: 0, outstanding: 0 };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Settlement desk"
        description="One settlement per approved claim and one successful payment per settlement. Payout requests are idempotent, so retries cannot pay twice."
      />

      {error ? <Alert title="Payout failed">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-[11px] uppercase tracking-wide text-sand-400">Paid</p>
          <p className="mt-2 font-mono text-2xl">{formatMoney(totals.paid)}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-[11px] uppercase tracking-wide text-sand-400">Outstanding</p>
          <p className="mt-2 font-mono text-2xl">{formatMoney(totals.outstanding)}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-[11px] uppercase tracking-wide text-sand-400">Settlements in view</p>
          <p className="mt-2 font-mono text-2xl">{settlements.data?.meta.total ?? '—'}</p>
        </div>
      </section>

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
          <option value="pending">Pending</option>
          <option value="processing">Processing</option>
          <option value="paid">Paid</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      {settlements.isLoading ? <Loading label="Loading settlements…" /> : null}

      {settlements.data && settlements.data.items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/15 p-8 text-center text-sm text-sand-400">
          No settlements match this filter.
        </p>
      ) : null}

      {settlements.data && settlements.data.items.length > 0 ? (
        <Table>
          <thead>
            <tr>
              <Th>Settlement</Th>
              <Th>Claim</Th>
              <Th>Amount</Th>
              <Th>Status</Th>
              <Th>Payment</Th>
              <Th>Created</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {settlements.data.items.map((settlement) => (
              <tr key={settlement.id}>
                <Td className="font-mono text-[11px]">{settlement.id.slice(0, 8)}…</Td>
                <Td>
                  <Link
                    href={`/claims/${settlement.claimId}`}
                    className="font-mono text-[11px] text-mint-300 hover:underline"
                  >
                    {settlement.claimId.slice(0, 8)}…
                  </Link>
                </Td>
                <Td className="whitespace-nowrap font-mono text-xs">
                  {formatMoney(settlement.amount, settlement.currency)}
                </Td>
                <Td>
                  <StatusBadge status={settlement.status} />
                </Td>
                <Td className="text-xs">
                  {settlement.paymentStatus ? (
                    <StatusBadge status={settlement.paymentStatus} />
                  ) : (
                    <span className="text-sand-400">—</span>
                  )}
                </Td>
                <Td className="whitespace-nowrap text-[10px] text-sand-400">
                  {formatDateTime(settlement.createdAt)}
                </Td>
                <Td>
                  {['pending', 'processing', 'failed'].includes(settlement.status) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={pay.isPending}
                      onClick={() => {
                        setError(null);
                        setNotice(null);
                        pay.mutate({ claimId: settlement.claimId, settlementId: settlement.id });
                      }}
                    >
                      Pay
                    </Button>
                  ) : (
                    <span className="text-[11px] text-sand-400">Settled</span>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : null}
    </div>
  );
}
