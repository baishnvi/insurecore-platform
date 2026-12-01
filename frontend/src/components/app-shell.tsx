'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { cx, Loading } from '@/components/ui';

const links = [
  { href: '/dashboard', label: 'Overview', roles: [] },
  { href: '/products', label: 'Products', roles: [] },
  { href: '/quotes', label: 'Quotes', roles: [] },
  { href: '/policies', label: 'Policies', roles: [] },
  { href: '/claims', label: 'Claims', roles: [] },
  { href: '/underwriting', label: 'Underwriting', roles: ['underwriter', 'admin'] },
  { href: '/finance', label: 'Finance', roles: ['finance_officer', 'admin'] },
  { href: '/admin', label: 'Admin', roles: ['admin'] },
];

function roleLabel(roles: string[]): string {
  return roles
    .map((role) => role.replace(/_/g, ' '))
    .map((role) => role.charAt(0).toUpperCase() + role.slice(1))
    .join(' · ');
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (auth.status === 'anonymous') router.replace('/login');
  }, [auth.status, router]);

  if (auth.status === 'loading') {
    return (
      <main className="mx-auto max-w-md px-6 py-24">
        <Loading label="Restoring your secure session…" />
      </main>
    );
  }

  if (auth.status === 'anonymous' || !auth.user) {
    return (
      <main className="mx-auto max-w-md px-6 py-24">
        <Loading label="Redirecting to sign in…" />
      </main>
    );
  }

  const visible = links.filter(
    (link) => link.roles.length === 0 || auth.user!.roles.some((role) => link.roles.includes(role)),
  );

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
          <Link href="/dashboard" className="flex shrink-0 items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-mint-400 font-mono text-xs font-bold text-ink-950">
              IC
            </span>
            <span className="hidden text-sm font-semibold tracking-tight sm:inline">InsureCore</span>
          </Link>

          <nav
            aria-label="Workspace"
            className="flex flex-1 items-center gap-1 overflow-x-auto text-xs"
          >
            {visible.map((link) => {
              const active =
                pathname === link.href || pathname.startsWith(`${link.href}/`);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cx(
                    'whitespace-nowrap rounded-full px-3 py-1.5 font-medium transition',
                    active
                      ? 'bg-mint-400/15 text-mint-300'
                      : 'text-sand-400 hover:bg-white/5 hover:text-sand-50',
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="hidden items-center gap-3 border-l border-white/10 pl-4 lg:flex">
            <div className="text-right">
              <p className="text-xs font-medium">{auth.user.fullName}</p>
              <p className="text-[10px] text-sand-400">{roleLabel(auth.user.roles)}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                void auth.logout().then(() => router.replace('/login'));
              }}
              className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-sand-200 transition hover:bg-white/5"
            >
              Sign out
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/5 px-4 py-2 lg:hidden">
          <p className="truncate text-[11px] text-sand-400">
            {auth.user.fullName} · {roleLabel(auth.user.roles)}
          </p>
          <button
            type="button"
            onClick={() => {
              void auth.logout().then(() => router.replace('/login'));
            }}
            className="text-[11px] text-mint-300"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">{children}</main>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-5 text-[11px] text-sand-400 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>InsureCore · Synthetic data only · Not a real insurer</p>
          <p className="font-mono">API /api/v1 · Decimal money · Append-only audit</p>
        </div>
      </footer>
    </div>
  );
}
