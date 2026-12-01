'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { Alert, Button, Field, inputClass, Loading } from '@/components/ui';

export default function RegisterPage() {
  const auth = useAuth();
  const router = useRouter();
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
  });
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

  function update(field: keyof typeof form) {
    return (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm((current) => ({ ...current, [field]: event.target.value }));
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await auth.register({
        email: form.email,
        password: form.password,
        fullName: form.fullName,
        phone: form.phone || undefined,
      });
      router.replace('/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-12">
      <Link href="/" className="mb-8 flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-lg bg-mint-400 font-mono text-xs font-bold text-ink-950">
          IC
        </span>
        <span className="text-base font-semibold">InsureCore</span>
      </Link>

      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h1 className="text-xl font-semibold">Create a policyholder account</h1>
        <p className="mt-1 text-xs text-sand-400">
          New accounts receive the policyholder role. Staff roles are granted by an administrator.
        </p>

        <form className="mt-6 space-y-4" onSubmit={onSubmit}>
          {error ? <Alert title="Registration failed">{error}</Alert> : null}
          <Field label="Full name" htmlFor="fullName">
            <input
              id="fullName"
              required
              minLength={2}
              maxLength={200}
              value={form.fullName}
              onChange={update('fullName')}
              className={inputClass}
            />
          </Field>
          <Field label="Email address" htmlFor="email">
            <input
              id="email"
              type="email"
              required
              autoComplete="username"
              value={form.email}
              onChange={update('email')}
              className={inputClass}
            />
          </Field>
          <Field label="Phone (optional)" htmlFor="phone">
            <input
              id="phone"
              type="tel"
              autoComplete="tel"
              value={form.phone}
              onChange={update('phone')}
              className={inputClass}
            />
          </Field>
          <Field label="Password" htmlFor="password" hint="At least 12 characters.">
            <input
              id="password"
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
              value={form.password}
              onChange={update('password')}
              className={inputClass}
            />
          </Field>
          <Field label="Confirm password" htmlFor="confirmPassword">
            <input
              id="confirmPassword"
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
              value={form.confirmPassword}
              onChange={update('confirmPassword')}
              className={inputClass}
            />
          </Field>
          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Creating account…' : 'Create account'}
          </Button>
        </form>

        <p className="mt-4 text-xs text-sand-400">
          Already registered?{' '}
          <Link href="/login" className="text-mint-300 hover:underline">
            Sign in
          </Link>
        </p>
      </section>
    </main>
  );
}
