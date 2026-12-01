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

const statuses = ['', 'quoted', 'referred', 'accepted', 'declined'];

export default function QuotesPage() {
  const { token } = useAuth();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const quotes = useQuery({
    queryKey: ['quotes', status, page],
    queryFn: () => api.quotes.list(token!, { status: status || undefined, page, pageSize: 10 }),
    enabled: Boolean(token),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Quotes"
        title="Quote pipeline"
        description="Every quote keeps its risk snapshot, pricing breakdown and rule version. Accepting a quote issues a policy exactly once."
        actions={
          <Link
            href="/quotes/new"
            className="rounded-full bg-mint-400 px-4 py-2 text-sm font-semibold text-ink-950 transition hover:bg-mint-300"
          >
            New quote
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs text-sand-400" htmlFor="status">
          Status
        </label>
        <select
          id="status"
          className={`${inputClass} max-w-48`}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          {statuses.map((value) => (
            <option key={value} value={value}>
              {value === '' ? 'All statuses' : value.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        {quotes.data ? (
          <p className="text-xs text-sand-400">
            {quotes.data.meta.total} quote{quotes.data.meta.total === 1 ? '' : 's'}
          </p>
        ) : null}
      </div>

      {quotes.isLoading ? <Loading label="Loading quotes…" /> : null}

      {quotes.data && quotes.data.items.length === 0 ? (
        <EmptyState
          title="No quotes match this filter"
          description="Create a quote to start the underwriting and policy flow."
        />
      ) : null}

      {quotes.data && quotes.data.items.length > 0 ? (
        <Table>
          <thead>
            <tr>
              <Th>Quote</Th>
              <Th>Customer</Th>
              <Th>Product</Th>
              <Th>Premium</Th>
              <Th>Period</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {quotes.data.items.map((quote) => (
              <tr key={quote.id} className="hover:bg-white/[0.02]">
                <Td>
                  <Link href={`/quotes/${quote.id}`} className="font-mono text-xs text-mint-300">
                    {quote.quoteNumber}
                  </Link>
                </Td>
                <Td>{quote.customerName ?? '—'}</Td>
                <Td>
                  <p className="text-sm">{quote.productName}</p>
                  <p className="font-mono text-[10px] text-sand-400">{quote.productCode}</p>
                </Td>
                <Td className="whitespace-nowrap font-mono text-xs">
                  {formatMoney(quote.premiumTotal)}
                </Td>
                <Td className="whitespace-nowrap text-xs">
                  {formatDate(quote.effectiveFrom)} → {formatDate(quote.effectiveTo)}
                </Td>
                <Td>
                  <StatusBadge status={quote.status} />
                </Td>
                <Td>
                  <Link href={`/quotes/${quote.id}`} className="text-xs text-mint-300 hover:underline">
                    Open
                  </Link>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : null}

      {quotes.data && quotes.data.meta.totalPages > 1 ? (
        <div className="flex items-center justify-between text-xs text-sand-400">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            className="rounded-full border border-white/15 px-3 py-1.5 disabled:opacity-40"
          >
            Previous
          </button>
          <span>
            Page {quotes.data.meta.page} of {quotes.data.meta.totalPages}
          </span>
          <button
            type="button"
            disabled={page >= quotes.data.meta.totalPages}
            onClick={() => setPage((value) => value + 1)}
            className="rounded-full border border-white/15 px-3 py-1.5 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      ) : null}
    </div>
  );
}
