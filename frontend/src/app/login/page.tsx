'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { Alert, Button, Field, inputClass, Loading } from '@/components/ui';

const demoAccounts = [
  { email: 'customer@insurecore.test', role: 'Policyholder' },
  { email: 'agent@insurecore.test', role: 'Agent' },
  { email: 'underwriter@insurecore.test', role: 'Underwriter' },
  { email: 'claims@insurecore.test', role: 'Claims officer' },
  { email: 'finance@insurecore.test', role: 'Finance officer' },
  { email: 'admin@insurecore.test', role: 'Administrator' },
];

export default function LoginPage() {
  const auth = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('customer@insurecore.test');
  const [password, setPassword] = useState('InsureCore!2026');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (auth.status === 'authenticated') router.replace('/dashboard');
  }, [auth.status, router]);

  if (auth.status === 'loading') {
    return (
      <main className="mx-auto max-w-md px-6 py-24">
        <Loading label="Checking your session…" />
      </main>
    );
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await auth.login(email, password);
      router.replace('/dashboard');
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Sign in failed. Please check your credentials.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col justify-center px-6 py-12">
      <div className="grid gap-10 lg:grid-cols-[1fr_0.9fr]">
        <section className="hidden flex-col justify-center lg:flex">
          <Link href="/" className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-mint-400 font-mono text-sm font-bold text-ink-950">
              IC
            </span>
            <span className="text-lg font-semibold">InsureCore</span>
          </Link>
          <h1 className="mt-10 max-w-lg text-4xl font-semibold leading-tight tracking-tight">
            One control plane for quotes, underwriting, policies and claims.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-6 text-sand-400">
            Server-enforced eligibility, Decimal money, idempotent payouts and an append-only audit
            trail. Every account below uses synthetic data only.
          </p>
          <dl className="mt-8 grid grid-cols-3 gap-3">
            {[
              ['6', 'roles'],
              ['/api/v1', 'versioned API'],
              ['0', 'stack traces'],
            ].map(([value, label]) => (
              <div key={label} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <dt className="font-mono text-xs text-mint-300">{value}</dt>
                <dd className="mt-1 text-[11px] text-sand-400">{label}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 shadow-2xl shadow-black/30">
          <h2 className="text-xl font-semibold">Sign in</h2>
          <p className="mt-1 text-xs text-sand-400">
            Access tokens stay in memory; the refresh token is an HttpOnly cookie.
          </p>

          <form className="mt-6 space-y-4" onSubmit={onSubmit}>
            {error ? <Alert title="Sign in failed">{error}</Alert> : null}
            <Field label="Email address" htmlFor="email">
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Password" htmlFor="password">
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClass}
              />
            </Field>
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          <p className="mt-4 text-xs text-sand-400">
            No account?{' '}
            <Link href="/register" className="text-mint-300 hover:underline">
              Register as a policyholder
            </Link>
          </p>

          <div className="mt-6 border-t border-white/10 pt-4">
            <p className="text-[11px] uppercase tracking-wide text-sand-400">Demo accounts</p>
            <div className="mt-2 grid gap-1.5">
              {demoAccounts.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  onClick={() => {
                    setEmail(account.email);
                    setPassword('InsureCore!2026');
                  }}
                  className="flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-[11px] transition hover:bg-white/5"
                >
                  <span className="font-mono text-sand-200">{account.email}</span>
                  <span className="text-sand-400">{account.role}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
