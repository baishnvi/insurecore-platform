import Link from 'next/link';
import { PhaseRoadmap } from '@/components/phase-roadmap';

const modules = [
  {
    tag: 'Quotes',
    title: 'Quote & underwriting',
    description:
      'Configurable products, coverage selections and rule-versioned premium calculation with a full decision trail.',
    accent: '01',
  },
  {
    tag: 'Policies',
    title: 'Policy lifecycle',
    description:
      'Issue, endorse and renew policies with effective-date guards, insured parties and immutable premium snapshots.',
    accent: '02',
  },
  {
    tag: 'Claims',
    title: 'Claims & evidence',
    description:
      'Intake, completeness checks, reviewer assignment and secure document access scoped to the right people.',
    accent: '03',
  },
  {
    tag: 'Assessment',
    title: 'Assessment & appeals',
    description:
      'Structured decisions, documented exclusions, separation of duties and an appeal path that cannot bypass checks.',
    accent: '04',
  },
  {
    tag: 'Finance',
    title: 'Settlement & payout',
    description:
      'Decimal money, idempotent payment requests and reconciliation evidence for every approved claim.',
    accent: '05',
  },
  {
    tag: 'Assurance',
    title: 'Audit & analytics',
    description:
      'Append-only audit history, anomaly indicators and operational reporting across every workflow transition.',
    accent: '06',
  },
];

const roles = [
  { name: 'Policyholder', detail: 'Quotes, policies, claims' },
  { name: 'Agent', detail: 'Customers & quote flow' },
  { name: 'Underwriter', detail: 'Risk & eligibility' },
  { name: 'Claims officer', detail: 'Evidence & assessment' },
  { name: 'Finance officer', detail: 'Settlement & payout' },
  { name: 'Admin', detail: 'Controls & reporting' },
];

const guardrails = [
  'Effective dates and coverage are checked server-side before any decision',
  'One immutable decision per claim version, enforced by unique constraints and row locks',
  'Payout requests carry idempotency keys so a retry can never pay twice',
  'Every sensitive action writes a traceable, append-only audit event',
];

const lifecycle = ['Quote', 'Underwrite', 'Issue', 'Claim', 'Assess', 'Settle'];

const claims = [
  { id: 'CLM-1042', label: 'Evidence complete', state: 'Review', tone: 'mint' },
  { id: 'CLM-1041', label: 'Duplicate signal', state: 'Blocked', tone: 'amber' },
  { id: 'CLM-1039', label: 'Settlement queued', state: 'Finance', tone: 'mint' },
];

export default function HomePage() {
  return (
    <main className="min-h-screen overflow-hidden">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-6 py-6">
        <Link href="/" className="flex items-center gap-3" aria-label="InsureCore home">
          <span className="grid size-9 place-items-center rounded-lg bg-mint-400 font-mono text-sm font-bold text-ink-950">
            IC
          </span>
          <span className="text-lg font-semibold tracking-tight">InsureCore</span>
        </Link>
        <nav
          className="hidden items-center gap-8 text-sm text-sand-400 md:flex"
          aria-label="Primary"
        >
          <a className="transition hover:text-sand-50" href="#modules">
            Platform
          </a>
          <a className="transition hover:text-sand-50" href="#guardrails">
            Controls
          </a>
          <a className="transition hover:text-sand-50" href="#roadmap">
            Roadmap
          </a>
        </nav>
        <div className="flex items-center gap-3">
          <span className="hidden rounded-full border border-white/10 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-sand-400 sm:inline">
            Synthetic data only
          </span>
          <a
            href="#modules"
            className="rounded-full bg-mint-400 px-4 py-2 text-sm font-semibold text-ink-950 transition hover:bg-mint-300"
          >
            Get a quote
          </a>
        </div>
      </header>

      <section className="relative mx-auto max-w-7xl px-6 pb-20 pt-14 lg:pt-24">
        <div className="hero-grid absolute inset-0 -z-10" aria-hidden="true" />
        <div
          className="glow absolute -right-40 top-0 -z-10 size-[520px] rounded-full blur-3xl"
          aria-hidden="true"
        />

        <div className="grid items-center gap-16 lg:grid-cols-[1.05fr_0.95fr]">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-mint-400/30 bg-mint-400/10 px-3 py-1 text-xs font-medium text-mint-300">
              <span className="size-1.5 rounded-full bg-mint-400" aria-hidden="true" />
              Digital insurance operations platform
            </p>
            <h1 className="mt-6 max-w-2xl text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
              Insurance operations,{' '}
              <span className="bg-gradient-to-r from-mint-300 to-sand-50 bg-clip-text text-transparent">
                without the blind spots.
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-sand-400 sm:text-lg">
              One control plane for quotes, underwriting, policies, endorsements, renewals, claims
              and settlement — with authorization and audit built into every transition.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <a
                href="#modules"
                className="rounded-full bg-mint-400 px-5 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-mint-300"
              >
                Start a quote
              </a>
              <a
                href="#roadmap"
                className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-sand-50 transition hover:border-white/30 hover:bg-white/5"
              >
                View delivery roadmap
              </a>
            </div>
            <dl className="mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-white/10 pt-6">
              <div>
                <dt className="text-xs text-sand-400">Money model</dt>
                <dd className="mt-1 text-sm font-medium">Decimal only</dd>
              </div>
              <div>
                <dt className="text-xs text-sand-400">Audit history</dt>
                <dd className="mt-1 text-sm font-medium">Append-only</dd>
              </div>
              <div>
                <dt className="text-xs text-sand-400">API</dt>
                <dd className="mt-1 text-sm font-medium">/api/v1</dd>
              </div>
            </dl>
          </div>

          <div className="relative">
            <div className="card-sheen rounded-2xl border border-white/10 p-6 shadow-2xl shadow-black/40">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-sand-400">
                    Operations snapshot
                  </p>
                  <h2 className="mt-1 text-lg font-semibold">Claims control tower</h2>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-mint-400/10 px-2.5 py-1 text-[11px] font-medium text-mint-300">
                  <span className="size-1.5 rounded-full bg-mint-400" aria-hidden="true" />
                  Live
                </span>
              </div>

              <div className="mt-6 grid grid-cols-3 gap-3">
                {[
                  { label: 'Open claims', value: '128' },
                  { label: 'Median decision', value: '2.4d' },
                  { label: 'STP rate', value: '61%' },
                ].map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded-xl border border-white/10 bg-ink-950/60 p-3"
                  >
                    <p className="text-[11px] text-sand-400">{metric.label}</p>
                    <p className="mt-1 text-xl font-semibold tracking-tight">{metric.value}</p>
                  </div>
                ))}
              </div>

              <div className="mt-5 space-y-2">
                {claims.map((claim) => (
                  <div
                    key={claim.id}
                    className="flex items-center justify-between rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-sand-400">{claim.id}</span>
                      <span className="text-sm">{claim.label}</span>
                    </div>
                    <span
                      className={
                        claim.tone === 'amber'
                          ? 'rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-400'
                          : 'rounded-full bg-mint-400/10 px-2 py-0.5 text-[11px] text-mint-300'
                      }
                    >
                      {claim.state}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-5 rounded-xl border border-dashed border-white/10 p-3">
                <div className="flex items-center justify-between text-[11px] text-sand-400">
                  <span>Lifecycle coverage</span>
                  <span>6 stages</span>
                </div>
                <div className="mt-3 flex items-center gap-1" aria-hidden="true">
                  {lifecycle.map((stage) => (
                    <span key={stage} className="h-1.5 flex-1 rounded-full bg-mint-400/70" />
                  ))}
                </div>
                <div className="mt-2 flex justify-between font-mono text-[9px] uppercase tracking-wide text-sand-400">
                  {lifecycle.map((stage) => (
                    <span key={stage}>{stage}</span>
                  ))}
                </div>
              </div>
            </div>
            <div
              className="absolute -bottom-4 -left-4 -z-10 h-full w-full rounded-2xl border border-mint-400/20"
              aria-hidden="true"
            />
          </div>
        </div>
      </section>

      <section aria-label="Platform roles" className="border-y border-white/10 bg-white/[0.02]">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-px px-6 py-8 sm:grid-cols-3 lg:grid-cols-6">
          {roles.map((role) => (
            <div key={role.name} className="px-2 py-3">
              <p className="text-sm font-medium">{role.name}</p>
              <p className="mt-0.5 text-xs text-sand-400">{role.detail}</p>
            </div>
          ))}
        </div>
      </section>

      <section
        id="modules"
        aria-labelledby="modules-heading"
        className="mx-auto max-w-7xl px-6 py-20"
      >
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-mint-400">Platform</p>
        <div className="mt-3 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <h2 id="modules-heading" className="max-w-xl text-3xl font-semibold tracking-tight">
            The whole policy and claims lifecycle, in one place
          </h2>
          <p className="max-w-md text-sm leading-6 text-sand-400">
            Purpose-built modules share one authorization model, one audit trail and one money
            representation.
          </p>
        </div>

        <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {modules.map((module) => (
            <article
              key={module.title}
              className="group rounded-2xl border border-white/10 bg-white/[0.02] p-6 transition hover:border-mint-400/30 hover:bg-white/[0.04]"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-wider text-sand-400">
                  {module.tag}
                </span>
                <span className="font-mono text-xs text-mint-400">{module.accent}</span>
              </div>
              <h3 className="mt-5 text-lg font-semibold">{module.title}</h3>
              <p className="mt-2 text-sm leading-6 text-sand-400">{module.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section
        id="guardrails"
        aria-labelledby="guardrails-heading"
        className="border-y border-white/10 bg-ink-900/60"
      >
        <div className="mx-auto grid max-w-7xl gap-12 px-6 py-20 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.25em] text-mint-400">Controls</p>
            <h2 id="guardrails-heading" className="mt-3 text-3xl font-semibold tracking-tight">
              A claim can never be approved or paid twice
            </h2>
            <p className="mt-4 max-w-md text-sm leading-6 text-sand-400">
              Eligibility, coverage, exclusions and effective dates are enforced by the API and the
              database — never by the browser alone.
            </p>
            <div className="mt-8 inline-flex items-center gap-3 rounded-xl border border-white/10 bg-ink-950/70 px-4 py-3">
              <span className="grid size-8 place-items-center rounded-lg bg-mint-400/10 font-mono text-[11px] text-mint-300">
                DB
              </span>
              <p className="text-xs leading-5 text-sand-400">
                Row locks + unique constraints
                <br />
                <span className="text-sand-50">documented concurrency control</span>
              </p>
            </div>
          </div>
          <ul className="space-y-3">
            {guardrails.map((guardrail, index) => (
              <li
                key={guardrail}
                className="flex items-start gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4"
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-full border border-mint-400/30 font-mono text-[11px] text-mint-300">
                  {index + 1}
                </span>
                <p className="pt-0.5 text-sm leading-6 text-sand-200">{guardrail}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <PhaseRoadmap />

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-8 text-xs text-sand-400 sm:flex-row sm:items-center sm:justify-between">
          <p>InsureCore · Synthetic data only · Not a real insurer</p>
          <p className="font-mono">v0.1.0 · Phase 1 scaffold</p>
        </div>
      </footer>
    </main>
  );
}
