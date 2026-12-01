'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatMoney, formatDate } from '@/lib/format';
import {
  Card,
  EmptyState,
  Loading,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Th,
} from '@/components/ui';

export default function DashboardPage() {
  const { token, user, hasRole } = useAuth();

  const quotes = useQuery({
    queryKey: ['quotes', 'recent'],
    queryFn: () => api.quotes.list(token!, { pageSize: 5 }),
    enabled: Boolean(token),
  });
  const policies = useQuery({
    queryKey: ['policies', 'recent'],
    queryFn: () => api.policies.list(token!, { pageSize: 5 }),
    enabled: Boolean(token),
  });
  const claims = useQuery({
    queryKey: ['claims', 'recent'],
    queryFn: () => api.claims.list(token!, { pageSize: 5 }),
    enabled: Boolean(token),
  });

  const loading = quotes.isLoading || policies.isLoading || claims.isLoading;

  const openClaims =
    claims.data?.items.filter((claim) =>
      ['submitted', 'information_requested', 'under_review', 'appealed'].includes(claim.status),
    ).length ?? 0;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Overview"
        title={`Welcome back, ${user?.fullName.split(' ')[0] ?? 'there'}`}
        description="A live view of the work your role can act on. Server-side authorization decides what is visible here."
        actions={
          <>
            <Link
              href="/quotes/new"
              className="rounded-full bg-mint-400 px-4 py-2 text-sm font-semibold text-ink-950 transition hover:bg-mint-300"
            >
              New quote
            </Link>
            <Link
              href="/claims/new"
              className="rounded-full border border-white/15 px-4 py-2 text-sm font-medium transition hover:bg-white/5"
            >
              Report a claim
            </Link>
          </>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Quotes in view', value: quotes.data?.meta.total ?? '—' },
          { label: 'Policies in view', value: policies.data?.meta.total ?? '—' },
          { label: 'Claims in view', value: claims.data?.meta.total ?? '—' },
          { label: 'Open claims', value: openClaims },
        ].map((metric) => (
          <Card key={metric.label}>
            <p className="text-[11px] uppercase tracking-wide text-sand-400">{metric.label}</p>
            <p className="mt-2 text-3xl font-semibold tracking-tight">{metric.value}</p>
          </Card>
        ))}
      </section>

      {hasRole('underwriter', 'admin', 'claims_officer', 'finance_officer') ? (
        <section className="grid gap-4 md:grid-cols-3">
          <Card className="md:col-span-2">
            <h2 className="text-sm font-semibold">Operational shortcuts</h2>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {[
                hasRole('underwriter', 'admin')
                  ? { href: '/underwriting', label: 'Underwriting queue', detail: 'Review referred quotes' }
                  : null,
                hasRole('claims_officer', 'admin')
                  ? { href: '/claims?assigned=me', label: 'My claim queue', detail: 'Assigned reviews' }
                  : null,
                hasRole('finance_officer', 'admin')
                  ? { href: '/finance', label: 'Settlement desk', detail: 'Pending payouts' }
                  : null,
                hasRole('admin')
                  ? { href: '/admin', label: 'Audit & controls', detail: 'Hash chain and roles' }
                  : null,
              ]
                .filter(Boolean)
                .map((item) => (
                  <Link
                    key={item!.href}
                    href={item!.href}
                    className="rounded-xl border border-white/10 bg-ink-950/40 p-4 transition hover:border-mint-400/30 hover:bg-white/[0.04]"
                  >
                    <p className="text-sm font-medium">{item!.label}</p>
                    <p className="mt-1 text-[11px] text-sand-400">{item!.detail}</p>
                  </Link>
                ))}
            </div>
          </Card>
          <Card>
            <h2 className="text-sm font-semibold">Your access</h2>
            <p className="mt-1 text-[11px] text-sand-400">Roles are enforced by the API.</p>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {user?.roles.map((role) => (
                <li key={role}>
                  <StatusBadge status={role.replace(/_/g, ' ')} tone="info" />
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[11px] leading-5 text-sand-400">
              Access tokens are short-lived and held in memory. The browser never stores a password
              hash, national ID or bank account number.
            </p>
          </Card>
        </section>
      ) : null}

      {loading ? <Loading label="Loading your workspace…" /> : null}

      <section className="grid gap-5 lg:grid-cols-2">
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recent quotes</h2>
            <Link href="/quotes" className="text-[11px] text-mint-300 hover:underline">
              View all
            </Link>
          </div>
          {quotes.data && quotes.data.items.length > 0 ? (
            <Table>
              <thead>
                <tr>
                  <Th>Quote</Th>
                  <Th>Product</Th>
                  <Th>Premium</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {quotes.data.items.map((quote) => (
                  <tr key={quote.id}>
                    <Td>
                      <Link href={`/quotes/${quote.id}`} className="font-mono text-xs text-mint-300">
                        {quote.quoteNumber}
                      </Link>
                    </Td>
                    <Td>{quote.productName}</Td>
                    <Td>{formatMoney(quote.premiumTotal, 'USD')}</Td>
                    <Td>
                      <StatusBadge status={quote.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState
              title="No quotes yet"
              description="Create a quote to see pricing, decision reasons and the policy path."
            />
          )}
        </div>

        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recent claims</h2>
            <Link href="/claims" className="text-[11px] text-mint-300 hover:underline">
              View all
            </Link>
          </div>
          {claims.data && claims.data.items.length > 0 ? (
            <Table>
              <thead>
                <tr>
                  <Th>Claim</Th>
                  <Th>Incident</Th>
                  <Th>Claimed</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {claims.data.items.map((claim) => (
                  <tr key={claim.id}>
                    <Td>
                      <Link href={`/claims/${claim.id}`} className="font-mono text-xs text-mint-300">
                        {claim.claimNumber}
                      </Link>
                    </Td>
                    <Td>{formatDate(claim.incidentAt)}</Td>
                    <Td>{formatMoney(claim.claimedAmount, claim.currency)}</Td>
                    <Td>
                      <StatusBadge status={claim.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState
              title="No claims yet"
              description="Claims submitted by policyholders you can access appear here."
            />
          )}
        </div>
      </section>
    </div>
  );
}
