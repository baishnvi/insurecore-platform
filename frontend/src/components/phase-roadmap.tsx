type PhaseStatus = 'in_progress' | 'planned';

interface Phase {
  number: number;
  title: string;
  status: PhaseStatus;
}

const phases: Phase[] = [
  { number: 1, title: 'Repo scaffold, tooling, diagrams', status: 'in_progress' },
  { number: 2, title: 'PostgreSQL schema, migrations, seed', status: 'planned' },
  { number: 3, title: 'Auth, RBAC & audit log', status: 'planned' },
  { number: 4, title: 'Premium engine & analytics', status: 'planned' },
  { number: 5, title: 'Claims workflow & idempotency', status: 'planned' },
  { number: 6, title: 'Payments, storage & notifications', status: 'planned' },
  { number: 7, title: 'Policyholder & staff portals', status: 'planned' },
  { number: 8, title: 'Full Docker stack', status: 'planned' },
  { number: 9, title: 'Git governance & CI/CD', status: 'planned' },
  { number: 10, title: 'OpenAPI & Postman', status: 'planned' },
  { number: 11, title: 'Deployment & backup drills', status: 'planned' },
  { number: 12, title: 'Docs, capstone & submission', status: 'planned' },
];

export function PhaseRoadmap() {
  return (
    <section
      id="roadmap"
      aria-labelledby="roadmap-heading"
      className="mx-auto max-w-7xl px-6 py-20"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.25em] text-mint-400">
            Delivery governance
          </p>
          <h2 id="roadmap-heading" className="mt-3 text-3xl font-semibold tracking-tight">
            Built in auditable phases
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-sand-400">
          Each phase ships with tests, conventional commits and a documented concurrency and
          authorization story. Nothing is approved twice.
        </p>
      </div>

      <ol
        aria-label="Delivery roadmap"
        className="mt-10 grid gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-3"
      >
        {phases.map((phase) => (
          <li
            key={phase.number}
            data-status={phase.status}
            className="flex items-start gap-4 bg-ink-950/95 p-5"
          >
            <span className="mt-0.5 font-mono text-xs text-sand-400">
              {String(phase.number).padStart(2, '0')}
            </span>
            <div className="flex-1">
              <p className="text-sm text-sand-50">{phase.title}</p>
              <p
                className={
                  phase.status === 'in_progress'
                    ? 'mt-2 text-xs font-medium text-mint-300'
                    : 'mt-2 text-xs text-sand-400'
                }
              >
                {phase.status === 'in_progress' ? 'In progress' : 'Planned'}
              </p>
            </div>
            {phase.status === 'in_progress' ? (
              <span className="mt-1 size-2 rounded-full bg-mint-400 shadow-[0_0_12px_2px_rgba(55,214,182,0.6)]" />
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
