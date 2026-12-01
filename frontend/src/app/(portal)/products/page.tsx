'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  Card,
  EmptyState,
  Loading,
  PageHeader,
  StatusBadge,
} from '@/components/ui';

export default function ProductsPage() {
  const { token } = useAuth();
  const products = useQuery({
    queryKey: ['products'],
    queryFn: () => api.products.list(token!),
    enabled: Boolean(token),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Catalogue"
        title="Insurance products"
        description="Each product is versioned with its own rule snapshot and coverage limits. Pricing is calculated by the analytics service, not the browser."
      />

      {products.isLoading ? <Loading label="Loading products…" /> : null}
      {products.isError ? (
        <EmptyState title="Products unavailable" description="Sign in again or retry shortly." />
      ) : null}

      {products.data && products.data.items.length === 0 ? (
        <EmptyState title="No products configured" description="An underwriter must publish a product first." />
      ) : null}

      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {products.data?.items.map((product) => (
          <Card key={product.id} className="flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wider text-sand-400">
                  {product.code}
                </p>
                <h2 className="mt-1 text-lg font-semibold">{product.name}</h2>
              </div>
              <StatusBadge status={product.status} />
            </div>
            <p className="mt-3 flex-1 text-sm leading-6 text-sand-400">
              {product.description || 'No description recorded.'}
            </p>
            <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
              <p className="text-[11px] text-sand-400">
                {product.versionCount ?? 0} version{(product.versionCount ?? 0) === 1 ? '' : 's'}
              </p>
              <Link
                href={`/quotes/new?productId=${product.id}`}
                className="rounded-full bg-mint-400/10 px-3 py-1.5 text-xs font-medium text-mint-300 transition hover:bg-mint-400/20"
              >
                Get a quote
              </Link>
            </div>
          </Card>
        ))}
      </section>
    </div>
  );
}
