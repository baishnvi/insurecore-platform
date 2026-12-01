'use client';

import Link from 'next/link';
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
} from '@/components/ui';

export default function UnderwritingPage() {
  const { token } = useAuth();
  const referred = useQuery({
    queryKey: ['quotes', 'referred'],
    queryFn: () => api.quotes.list(token!, { status: 'referred', pageSize: 25 }),
    enabled: Boolean(token),
  });
  const quoted = useQuery({
    queryKey: ['quotes', 'quoted'],
    queryFn: () => api.quotes.list(token!, { status: 'quoted', pageSize: 10 }),
    enabled: Boolean(token),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Underwriting"
        title="Referral queue"
        description="Quotes above the product referral threshold wait here. Manual decisions are recorded with reason codes and never mutate the original risk snapshot."
      />

      {referred.isLoading ? <Loading label="Loading referrals…" /> : null}

      {referred.data && referred.data.items.length === 0 ? (
        <EmptyState
          title="No referrals waiting"
          description="Quotes that exceed their product referral threshold will appear here."
        />
      ) : null}

      {referred.data && referred.data.items.length > 0 ? (
        <Table>
          <thead>
            <tr>
              <Th>Quote</Th>
              <Th>Customer</Th>
              <Th>Product</Th>
              <Th>Premium</Th>
              <Th>Term</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {referred.data.items.map((quote) => (
              <tr key={quote.id} className="hover:bg-white/[0.02]">
                <Td>
                  <Link href={`/quotes/${quote.id}`} className="font-mono text-xs text-mint-300">
                    {quote.quoteNumber}
                  </Link>
                </Td>
                <Td>{quote.customerName ?? '—'}</Td>
                <Td>{quote.productName}</Td>
                <Td className="font-mono text-xs">{formatMoney(quote.premiumTotal)}</Td>
                <Td className="whitespace-nowrap text-xs">
                  {formatDate(quote.effectiveFrom)} → {formatDate(quote.effectiveTo)}
                </Td>
                <Td>
                  <StatusBadge status={quote.status} />
                </Td>
                <Td>
                  <Link href={`/quotes/${quote.id}`} className="text-xs text-mint-300 hover:underline">
                    Review
                  </Link>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : null}

      <div>
        <h2 className="mb-3 text-sm font-semibold">Recently approved quotes</h2>
        {quoted.data && quoted.data.items.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>Quote</Th>
                <Th>Customer</Th>
                <Th>Premium</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {quoted.data.items.map((quote) => (
                <tr key={quote.id}>
                  <Td className="font-mono text-xs">{quote.quoteNumber}</Td>
                  <Td>{quote.customerName ?? '—'}</Td>
                  <Td className="font-mono text-xs">{formatMoney(quote.premiumTotal)}</Td>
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
        ) : (
          <EmptyState title="No quoted quotes" description="Accepted and recently approved quotes appear here." />
        )}
      </div>
    </div>
  );
}
