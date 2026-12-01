'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { formatDate, formatDateTime, isoDate, titleCase } from '@/lib/format';
import {
  Alert,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Th,
  inputClass,
} from '@/components/ui';

const roles = ['policyholder', 'agent', 'underwriter', 'claims_officer', 'finance_officer', 'admin'];
type Tab = 'users' | 'audit' | 'analytics' | 'products';

export default function AdminPage() {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('users');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => api.users.list(token!, { pageSize: 50 }),
    enabled: Boolean(token),
  });

  const audit = useQuery({
    queryKey: ['audit'],
    queryFn: () => api.audit.list(token!, { pageSize: 25 }),
    enabled: Boolean(token),
  });

  const verify = useQuery({
    queryKey: ['audit', 'verify'],
    queryFn: () => api.audit.verify(token!),
    enabled: Boolean(token),
  });

  const portfolio = useQuery({
    queryKey: ['analytics', 'portfolio'],
    queryFn: () => api.analytics.portfolio(token!),
    enabled: Boolean(token && tab === 'analytics'),
    retry: false,
  });

  const claimsReport = useQuery({
    queryKey: ['analytics', 'claims'],
    queryFn: () => api.analytics.claims(token!),
    enabled: Boolean(token && tab === 'analytics'),
    retry: false,
  });

  const underwritingReport = useQuery({
    queryKey: ['analytics', 'underwriting'],
    queryFn: () => api.analytics.underwriting(token!),
    enabled: Boolean(token && tab === 'analytics'),
    retry: false,
  });

  const grant = useMutation({
    mutationFn: (input: { id: string; role: string }) =>
      api.users.grantRole(token!, input.id, input.role),
    onSuccess: async () => {
      setError(null);
      setNotice('Role granted. The next sign-in includes the new permission.');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'The role could not be granted.'),
  });

  const revoke = useMutation({
    mutationFn: (input: { id: string; role: string }) =>
      api.users.revokeRole(token!, input.id, input.role),
    onSuccess: async () => {
      setError(null);
      setNotice('Role revoked.');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'The role could not be revoked.'),
  });

  const [productForm, setProductForm] = useState({
    code: '',
    name: '',
    description: '',
    effectiveFrom: isoDate(0),
    effectiveTo: isoDate(365),
    baseRate: '0.010000',
    coverageCode: 'core',
    coverageName: 'Core cover',
    limitAmount: '100000.00',
    deductible: '1000.00',
    rate: '0.010000',
  });
  const [creating, setCreating] = useState(false);

  async function createProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCreating(true);
    try {
      await api.products.create(token!, {
        code: productForm.code,
        name: productForm.name,
        description: productForm.description,
        effectiveFrom: productForm.effectiveFrom,
        effectiveTo: productForm.effectiveTo,
        ruleConfig: {
          base_rate: productForm.baseRate,
          minimum_premium: '100.00',
          tax_rate: '0.05',
          underwriting_referral_threshold: '5000.00',
          coverage_rates: [{ code: productForm.coverageCode, rate: productForm.rate }],
        },
        coverages: [
          {
            code: productForm.coverageCode,
            name: productForm.coverageName,
            limitAmount: productForm.limitAmount,
            deductible: productForm.deductible,
            rate: productForm.rate,
            required: true,
          },
        ],
      });
      setNotice('Product published with its first version and rule snapshot.');
      await queryClient.invalidateQueries({ queryKey: ['products'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The product could not be created.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Controls, roles and audit"
        description="Administrators manage role assignments, inspect the hash-chained audit trail and review read-only analytics. Analytics never approve or pay claims."
      />

      {error ? <Alert title="Action failed">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <div className="flex flex-wrap gap-1 rounded-full border border-white/10 p-1 text-xs">
        {(['users', 'audit', 'analytics', 'products'] as Tab[]).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={
              tab === value
                ? 'rounded-full bg-mint-400 px-3 py-1.5 font-semibold text-ink-950'
                : 'rounded-full px-3 py-1.5 text-sand-300 hover:bg-white/5'
            }
          >
            {titleCase(value)}
          </button>
        ))}
      </div>

      {tab === 'users' ? (
        <Card>
          <h2 className="text-sm font-semibold">Users and roles</h2>
          <p className="mt-1 text-[11px] text-sand-400">
            Role changes take effect on the user&apos;s next sign-in because roles are embedded in
            the access token.
          </p>
          {users.isLoading ? <Loading label="Loading users…" /> : null}
          {users.data ? (
            <Table>
              <thead>
                <tr>
                  <Th>User</Th>
                  <Th>Status</Th>
                  <Th>Roles</Th>
                  <Th>Grant</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {users.data.items.map((entry) => (
                  <tr key={entry.id}>
                    <Td>
                      <p>{entry.fullName}</p>
                      <p className="text-[10px] text-sand-400">{entry.email}</p>
                    </Td>
                    <Td>
                      <StatusBadge status={entry.status} />
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {entry.roles.map((role) => (
                          <button
                            key={role}
                            type="button"
                            disabled={revoke.isPending || (entry.id === user?.id && role === 'admin')}
                            onClick={() => {
                              setError(null);
                              setNotice(null);
                              revoke.mutate({ id: entry.id, role });
                            }}
                            title="Click to revoke"
                            className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] text-sand-200 hover:border-rose-400/40 hover:text-rose-300"
                          >
                            {role} ×
                          </button>
                        ))}
                      </div>
                    </Td>
                    <Td>
                      <select
                        aria-label={`Grant a role to ${entry.email}`}
                        className={`${inputClass} max-w-40 text-[11px]`}
                        value=""
                        onChange={(event) => {
                          if (!event.target.value) return;
                          setError(null);
                          setNotice(null);
                          grant.mutate({ id: entry.id, role: event.target.value });
                        }}
                      >
                        <option value="">Grant role…</option>
                        {roles
                          .filter((role) => !entry.roles.includes(role))
                          .map((role) => (
                            <option key={role} value={role}>
                              {role}
                            </option>
                          ))}
                      </select>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : null}
        </Card>
      ) : null}

      {tab === 'audit' ? (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">Audit chain integrity</h2>
                <p className="mt-1 text-[11px] text-sand-400">
                  Each event hash covers the previous hash, so silent edits break verification.
                </p>
              </div>
              {verify.data ? (
                <StatusBadge
                  status={verify.data.data.valid ? 'valid' : 'tampered'}
                  tone={verify.data.data.valid ? 'positive' : 'danger'}
                />
              ) : null}
            </div>
            {verify.data ? (
              <p className="mt-3 text-xs text-sand-400">
                {verify.data.data.checked} events checked
                {verify.data.data.brokenAt ? ` · first break ${verify.data.data.brokenAt}` : ''}
              </p>
            ) : null}
          </Card>

          <Card>
            <h2 className="text-sm font-semibold">Recent audit events</h2>
            {audit.isLoading ? <Loading label="Loading audit trail…" /> : null}
            {audit.data ? (
              <Table>
                <thead>
                  <tr>
                    <Th>When</Th>
                    <Th>Actor</Th>
                    <Th>Action</Th>
                    <Th>Resource</Th>
                    <Th>Hash</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {audit.data.items.map((event) => (
                    <tr key={event.id}>
                      <Td className="whitespace-nowrap text-[10px] text-sand-400">
                        {formatDateTime(event.occurredAt)}
                      </Td>
                      <Td className="text-[11px]">{event.actorRole ?? 'system'}</Td>
                      <Td className="font-mono text-[11px] text-mint-300">{event.action}</Td>
                      <Td className="text-[11px]">
                        {event.resourceType}
                        {event.resourceId ? (
                          <span className="text-sand-400"> · {event.resourceId.slice(0, 8)}…</span>
                        ) : null}
                      </Td>
                      <Td className="font-mono text-[10px] text-sand-400">
                        {event.eventHash.slice(0, 12)}…
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : null}
          </Card>
        </div>
      ) : null}

      {tab === 'analytics' ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <h2 className="text-sm font-semibold">Portfolio</h2>
            {portfolio.isLoading ? <Loading label="Loading portfolio report…" /> : null}
            {portfolio.isError ? (
              <p className="mt-2 text-xs text-sand-400">
                Analytics service unavailable. Reports are read-only and never block policy or claim
                operations.
              </p>
            ) : null}
            {portfolio.data ? (
              <ReportTable report={portfolio.data.data} />
            ) : null}
          </Card>
          <Card>
            <h2 className="text-sm font-semibold">Claims</h2>
            {claimsReport.isLoading ? <Loading label="Loading claims report…" /> : null}
            {claimsReport.isError ? (
              <p className="mt-2 text-xs text-sand-400">Analytics service unavailable.</p>
            ) : null}
            {claimsReport.data ? <ReportTable report={claimsReport.data.data} /> : null}
          </Card>
          <Card className="lg:col-span-2">
            <h2 className="text-sm font-semibold">Underwriting</h2>
            {underwritingReport.isLoading ? <Loading label="Loading underwriting report…" /> : null}
            {underwritingReport.isError ? (
              <p className="mt-2 text-xs text-sand-400">Analytics service unavailable.</p>
            ) : null}
            {underwritingReport.data ? <ReportTable report={underwritingReport.data.data} /> : null}
          </Card>
        </div>
      ) : null}

      {tab === 'products' ? (
        <Card>
          <h2 className="text-sm font-semibold">Publish a product</h2>
          <p className="mt-1 text-[11px] text-sand-400">
            A product starts with version 1 and an immutable rule snapshot. Codes are uppercase.
          </p>
          <form onSubmit={createProduct} className="mt-4 grid gap-4 md:grid-cols-2">
            <Field label="Product code" htmlFor="code">
              <input
                id="code"
                required
                pattern="[A-Z][A-Z0-9_]{2,30}"
                className={inputClass}
                value={productForm.code}
                onChange={(event) => setProductForm({ ...productForm, code: event.target.value.toUpperCase() })}
              />
            </Field>
            <Field label="Product name" htmlFor="name">
              <input
                id="name"
                required
                className={inputClass}
                value={productForm.name}
                onChange={(event) => setProductForm({ ...productForm, name: event.target.value })}
              />
            </Field>
            <Field label="Description" htmlFor="description">
              <input
                id="description"
                className={inputClass}
                value={productForm.description}
                onChange={(event) =>
                  setProductForm({ ...productForm, description: event.target.value })
                }
              />
            </Field>
            <Field label="Base rate" htmlFor="baseRate">
              <input
                id="baseRate"
                className={inputClass}
                value={productForm.baseRate}
                onChange={(event) => setProductForm({ ...productForm, baseRate: event.target.value })}
              />
            </Field>
            <Field label="Effective from" htmlFor="effectiveFrom">
              <input
                id="effectiveFrom"
                type="date"
                className={inputClass}
                value={productForm.effectiveFrom}
                onChange={(event) =>
                  setProductForm({ ...productForm, effectiveFrom: event.target.value })
                }
              />
            </Field>
            <Field label="Effective to" htmlFor="effectiveTo">
              <input
                id="effectiveTo"
                type="date"
                className={inputClass}
                value={productForm.effectiveTo}
                onChange={(event) =>
                  setProductForm({ ...productForm, effectiveTo: event.target.value })
                }
              />
            </Field>
            <Field label="Coverage code" htmlFor="coverageCode">
              <input
                id="coverageCode"
                className={inputClass}
                value={productForm.coverageCode}
                onChange={(event) =>
                  setProductForm({ ...productForm, coverageCode: event.target.value })
                }
              />
            </Field>
            <Field label="Coverage name" htmlFor="coverageName">
              <input
                id="coverageName"
                className={inputClass}
                value={productForm.coverageName}
                onChange={(event) =>
                  setProductForm({ ...productForm, coverageName: event.target.value })
                }
              />
            </Field>
            <Field label="Coverage limit" htmlFor="limitAmount">
              <input
                id="limitAmount"
                className={inputClass}
                value={productForm.limitAmount}
                onChange={(event) =>
                  setProductForm({ ...productForm, limitAmount: event.target.value })
                }
              />
            </Field>
            <Field label="Deductible" htmlFor="deductible">
              <input
                id="deductible"
                className={inputClass}
                value={productForm.deductible}
                onChange={(event) =>
                  setProductForm({ ...productForm, deductible: event.target.value })
                }
              />
            </Field>
            <Field label="Coverage rate" htmlFor="rate">
              <input
                id="rate"
                className={inputClass}
                value={productForm.rate}
                onChange={(event) => setProductForm({ ...productForm, rate: event.target.value })}
              />
            </Field>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={creating}>
                {creating ? 'Publishing…' : 'Publish product'}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <p className="text-[11px] text-sand-400">
        Signed in as {user?.email} · today {formatDate(isoDate(0))}
      </p>
    </div>
  );
}

function ReportTable({ report }: { report: Record<string, unknown> }) {
  const entries = Object.entries(report).filter(([, value]) => typeof value !== 'object');
  const rows =
    (report.byStatus as Array<Record<string, unknown>> | undefined) ??
    (report.byProduct as Array<Record<string, unknown>> | undefined) ??
    (report.byType as Array<Record<string, unknown>> | undefined) ??
    [];
  return (
    <div className="mt-3 space-y-3">
      <dl className="grid grid-cols-2 gap-2 text-xs">
        {entries.map(([key, value]) => (
          <div key={key} className="rounded-lg border border-white/10 px-3 py-2">
            <dt className="text-[10px] uppercase tracking-wide text-sand-400">{titleCase(key)}</dt>
            <dd className="mt-1 font-mono">{String(value)}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 0 ? (
        <Table>
          <thead>
            <tr>
              {Object.keys(rows[0] ?? {}).map((key) => (
                <Th key={key}>{titleCase(key)}</Th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {rows.map((row, index) => (
              <tr key={index}>
                {Object.keys(rows[0] ?? {}).map((key) => (
                  <Td key={key} className="font-mono text-[11px]">
                    {String(row[key] ?? '—')}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      ) : null}
    </div>
  );
}
