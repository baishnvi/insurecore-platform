# InsureCore

Digital insurance policy, underwriting and claims management platform. **Synthetic data only.**

InsureCore covers the full insurance operations lifecycle: quotes, underwriting, policy issue,
endorsements, renewals, claims intake, evidence, assessment, appeals, settlement and audit — with
role-based and record-level access control.

> Current status: **Phase 1 — scaffold, tooling, compose skeleton and diagrams.** See
> [docs/LIMITATIONS.md](docs/LIMITATIONS.md) for what is intentionally not built yet.

## Architecture at a glance

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 16 App Router, TypeScript, Tailwind CSS 4, TanStack Query, Zod |
| Business API | Node.js 24, Express 5, TypeScript, Zod, pino |
| Database | PostgreSQL 17 (migrations arrive in Phase 2) |
| Cache / jobs | Redis 7 + BullMQ |
| Analytics | Python 3, FastAPI, Pydantic, pytest (read-only, never auto-decides) |
| Auth | JWT access tokens + rotating refresh tokens, RBAC + record-level authorization |
| Tests | Vitest, React Testing Library, Supertest, pytest, Playwright |
| Ops | Docker, Docker Compose, GitHub Actions, Caddy TLS |

Full diagrams: [architecture](docs/architecture.md) · [ER model](docs/er.md) ·
[data flows](docs/data-flow.md).

## Repository layout

```
.
├── frontend/                 # Next.js App Router app
│   └── src/
│       ├── app/              # routes, layout, error boundaries
│       ├── components/       # UI + providers
│       └── lib/              # typed API client (Zod)
├── backend/                  # Express business API
│   ├── src/
│   │   ├── config/           # validated environment
│   │   ├── http/             # errors, request IDs, response helpers
│   │   ├── observability/    # structured logging
│   │   ├── routes/           # /health, /ready (more in Phase 3+)
│   │   ├── readiness.ts      # dependency probes
│   │   ├── lifecycle.ts      # graceful shutdown hooks
│   │   └── server.ts
│   └── tests/                # Vitest + Supertest
├── analytics/                # FastAPI analytics service
│   ├── app/                  # API entrypoint
│   └── tests/                # pytest
├── infra/                    # Dockerfiles, backups, proxy config (later)
├── docs/                     # architecture, ER, data flows, ADRs, assessment matrix
├── docker-compose.yml        # local stack skeleton
└── .env.example              # safe local defaults; copy to .env
```

## Prerequisites

- Node.js **22+** (Node 24 recommended, see `.nvmrc`)
- npm 10+
- Python **3.11+** (3.13/3.14 tested)
- Docker Desktop / Docker Engine with Compose v2 (for the containerized stack)
- Git

## Environment

```bash
cp .env.example .env       # Windows PowerShell: Copy-Item .env.example .env
```

`.env` is git-ignored. Never commit real credentials. All values in `.env.example` are local sandbox
defaults. Generate real JWT secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Backend environment is validated at startup with Zod; invalid configuration fails fast without
printing secret values.

## Install and run

### Backend API

```bash
npm install
npm run dev --workspace backend
# http://localhost:4000/api/v1/health
# http://localhost:4000/api/v1/ready
```

### Frontend

```bash
npm run dev --workspace frontend
# http://localhost:3000
```

Both together:

```bash
npm run dev
```

### Analytics (Python)

```bash
cd analytics
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest
uvicorn app.main:app --reload --port 8000
# http://localhost:8000/health
```

## Tests

```bash
npm test                  # backend + frontend (Vitest, coverage)
npm run test:backend
npm run test:frontend
npm run lint
npm run typecheck
python -m pytest analytics   # analytics
```

Coverage reports are written to `backend/coverage/` and `frontend/coverage/`.

Phase 1 suites cover the health/readiness contract, request-ID sanitization, CORS, error-envelope
safety, graceful-shutdown hooks, the frontend landing page/roadmap, the typed API client, and the
analytics health contract.

## API quick check

```bash
curl -i http://localhost:4000/api/v1/health
curl -i http://localhost:4000/api/v1/ready
```

Response contract:

```json
{
  "data": { "status": "ok", "service": "insurecore-api", "version": "0.1.0" },
  "meta": { "requestId": "..." }
}
```

Errors always use:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route GET /api/v1/nope was not found",
    "requestId": "..."
  }
}
```

## Docker (skeleton)

The Compose file wires Postgres, Redis, the API, analytics and the frontend with healthchecks. It is
completed in Phase 8 (migrations, document worker, TLS proxy).

```bash
docker compose config     # validate
docker compose up --build # requires a populated .env
```

## Engineering conventions

- **Server-side validation always.** Browser checks are UX only.
- **Money is Decimal** (`NUMERIC` in Postgres, decimal arithmetic in Python). No floating point for
  persisted amounts.
- **Transactions + explicit concurrency control**; see
  [ADR 0002](docs/adr/0002-money-and-concurrency.md).
- **Idempotency keys** for retryable mutations and provider calls.
- **No secrets, stack traces or sensitive data** in git, logs or API responses.
- **Every feature ships with tests**: success, invalid input, authorization/boundary and a failure
  path.
- Conventional commits, phase-scoped. Each phase ends with a green test run and a summary.

## Documentation

- [Architecture](docs/architecture.md)
- [ER model](docs/er.md)
- [Data flows](docs/data-flow.md)
- [Assessment matrix](docs/ASSESSMENT-MATRIX.md)
- [ADR 0001 — API contract](docs/adr/0001-api-contract.md)
- [ADR 0002 — Money, transactions, idempotency](docs/adr/0002-money-and-concurrency.md)
- [Limitations](docs/LIMITATIONS.md)
- Capstone: `docs/CAPSTONE.md` (Phase 12)
- API reference: OpenAPI + Postman (Phase 10)
- Deployment notes, backup/restore drill (Phase 11)

## License

Private demonstration project. Synthetic data only; not for production insurance use.
