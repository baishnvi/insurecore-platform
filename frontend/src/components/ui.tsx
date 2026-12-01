import type { ReactNode } from 'react';
import { titleCase } from '@/lib/format';

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        'rounded-2xl border border-white/10 bg-white/[0.03] p-5 shadow-xl shadow-black/10',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 border-b border-white/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow ? (
          <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-mint-400">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {description ? <p className="mt-2 max-w-2xl text-sm text-sand-400">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

const toneClasses: Record<string, string> = {
  positive: 'bg-mint-400/10 text-mint-300 border-mint-400/25',
  warning: 'bg-amber-400/10 text-amber-400 border-amber-400/25',
  danger: 'bg-rose-400/10 text-rose-300 border-rose-400/25',
  neutral: 'bg-white/5 text-sand-200 border-white/15',
  info: 'bg-sky-400/10 text-sky-300 border-sky-400/25',
};

const statusTones: Record<string, keyof typeof toneClasses> = {
  active: 'positive',
  quoted: 'info',
  accepted: 'positive',
  referred: 'warning',
  declined: 'danger',
  expired: 'neutral',
  pending: 'warning',
  processing: 'info',
  paid: 'positive',
  succeeded: 'positive',
  failed: 'danger',
  approved: 'positive',
  partially_approved: 'warning',
  rejected: 'danger',
  under_review: 'info',
  information_requested: 'warning',
  appealed: 'warning',
  settled: 'positive',
  withdrawn: 'neutral',
  clean: 'positive',
  quarantined: 'danger',
  cancelled: 'neutral',
  submitted: 'info',
  open: 'info',
};

export function StatusBadge({
  status,
  tone,
}: {
  status: string;
  tone?: keyof typeof toneClasses;
}) {
  const resolved = tone ?? statusTones[status] ?? 'neutral';
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium',
        toneClasses[resolved],
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {titleCase(status)}
    </span>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary: 'bg-mint-400 text-ink-950 hover:bg-mint-300 disabled:bg-mint-400/40',
    secondary: 'border border-white/15 bg-white/5 text-sand-50 hover:bg-white/10',
    ghost: 'text-sand-200 hover:bg-white/5',
    danger: 'bg-rose-500/90 text-white hover:bg-rose-500',
  };
  return (
    <button
      {...props}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition disabled:cursor-not-allowed disabled:opacity-60',
        size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm',
        variants[variant],
        props.className,
      )}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <label className="block" htmlFor={htmlFor}>
      <span className="mb-1.5 block text-xs font-medium text-sand-200">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-sand-400">{hint}</span> : null}
    </label>
  );
}

export const inputClass =
  'w-full rounded-xl border border-white/15 bg-ink-950/70 px-3 py-2 text-sm text-sand-50 placeholder:text-sand-400/60 focus:border-mint-400/60 focus:outline-none focus:ring-2 focus:ring-mint-400/20';

export function Alert({
  tone = 'danger',
  title,
  children,
}: {
  tone?: 'danger' | 'warning' | 'info' | 'success';
  title?: string;
  children: ReactNode;
}) {
  const tones = {
    danger: 'border-rose-400/30 bg-rose-400/10 text-rose-200',
    warning: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
    info: 'border-sky-400/30 bg-sky-400/10 text-sky-200',
    success: 'border-mint-400/30 bg-mint-400/10 text-mint-200',
  };
  return (
    <div role="alert" className={cx('rounded-xl border px-4 py-3 text-sm', tones[tone])}>
      {title ? <p className="font-semibold">{title}</p> : null}
      <div className={title ? 'mt-1' : ''}>{children}</div>
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-6 text-sm text-sand-400">
      <span className="size-4 animate-spin rounded-full border-2 border-mint-400/40 border-t-mint-400" />
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-white/15 px-6 py-12 text-center">
      <p className="text-sm font-medium">{title}</p>
      {description ? <p className="mx-auto mt-2 max-w-md text-xs text-sand-400">{description}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-sand-400">{label}</dt>
      <dd className="mt-1 text-sm text-sand-50">{children}</dd>
    </div>
  );
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-white/10">
      <table className="min-w-full divide-y divide-white/10 text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({ children }: { children?: ReactNode }) {
  return (
    <th className="whitespace-nowrap px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-sand-400">
      {children}
    </th>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cx('px-4 py-3 align-middle text-sand-200', className)}>{children}</td>;
}
