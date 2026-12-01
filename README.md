# InsureCore

Digital insurance policy, underwriting and claims management platform. **Synthetic data only.**

InsureCore covers the full insurance operations lifecycle: quotes, underwriting, policy issue,
endorsements, renewals, claims intake, evidence, assessment, appeals, settlement and audit, with
role-based and record-level access control.

> Status: **all phases implemented.** Backend integration suite 62/62, analytics pytest 21/21,
> frontend Vitest suites green, production build green. See [docs/CAPSTONE.md](docs/CAPSTONE.md) for
> the injected double-approval / double-payout exercise.

## Architecture at a glance

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 16 App Router, TypeScript, Tailwind CSS 4, TanStack Query, Zod |
| Business API | Node.js 24, Express 5, TypeScript, Zod, pino |
| Database | PostgreSQL 17 (`NUMERIC` money, migrations via node-pg-migrate) |
| Cache / jobs | Redis 7 + BullMQ (document scan, completeness) |
| Analytics | Python 3, FastAPI, Pydantic, pytest (pricing + read-only reports, never auto-decides) |
| Auth | JWT access tokens + rotating refresh tokens, RBAC + record-level authorization |
| Tests | Vitest, React Testing Library, Supertest, pytest |
| Ops | Docker, Docker Compose, Caddy TLS, GitHub Actions |

Diagrams: [architecture](docs/architecture.md) - [ER model](docs/er.md) -
[data flows](docs/data-flow.md).

## Repository layout

```
frontend/            Next.js App Router app (portal UI + typed API client)
backend/             Express business API, domain services, migrations, tests
analytics/           FastAPI pricing + read-only reports, pytest
infra/               Dockerfiles, Caddyfile, backup/restore scripts
docs/                architecture, ER, data flows, ADRs, OpenAPI, Postman, capstone, deployment
docker-compose.yml   full local stack (api, worker, analytics, frontend, postgres, redis, sandbox)
```

## Prerequisites

- Node.js **22+** (Node 24 recommended, see `.nvmrc`) and npm 10+
- Python **3.11+**
- Docker Engine / Docker Desktop with Compose v2 (for Postgres, Redis and the containerised stack)
- Git

## Environment

```powershell
Copy-Item .env.example .env      # macOS/Linux: cp .env.example .env
```

`.env` is git-ignored; never commit real credentials. The template's defaults are safe local values.
Generate real secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

The backend validates its environment at startup and fails fast without printing secret values.

## Run it (local development)

Ports used by the template: **API 4100**, **web 3100**, **analytics 8001**, **Postgres 5433**,
**Redis 6381**.

### 1. Start Postgres and Redis

```bash
docker compose up -d postgres redis
```

If your `.env` uses different host ports, adjust `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT` or the URLs
in `.env`.

### 2. Install dependencies

```bash
npm install
```

### 3. Migrate and seed the database (first run only)

```bash
npm run migrate --workspace backend
npm run seed --workspace backend
```

### 4. Start the analytics service

```bash
cd analytics
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1   macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --host 127.0.0.1 --port 8001
```

### 5. Start the API and web app

From the repository root, in two terminals:

```bash
npm run dev --workspace backend      # http://localhost:4100
npm run dev --workspace frontend     # http://localhost:3100
```

Or both together:

```bash
npm run dev
```

Open **http://localhost:3100** and sign in.

### Demo accounts

Password for every seeded account: `InsureCore!2026`

| Email | Role |
| --- | --- |
| `customer@insurecore.test` | policyholder |
| `agent@insurecore.test` | agent |
| `underwriter@insurecore.test` | underwriter |
| `claims@insurecore.test` | claims officer |
| `finance@insurecore.test` | finance officer |
| `admin@insurecore.test` | administrator |

Seeded data includes 3 products, 3 policies (`P-2026-AUTO-1001`, `P-2026-HOME-2001`,
`P-2026-TRIP-3001`) and 5 claims in different states.

## Health and readiness

The API serves both versioned and unversioned probes:

```bash
curl -i http://localhost:4100/health
curl -i http://localhost:4100/ready
```

Response contract:

```json
{ "data": { "status": "ok", "service": "insurecore-api", "version": "0.1.0" },
  "meta": { "requestId": "..." } }
```

Errors always use:

```json
{ "error": { "code": "NOT_FOUND", "message": "...", "requestId": "..." } }
```

Business endpoints live under `/api/v1`.

## Tests

```bash
npm test                    # backend + frontend
npm run test:backend
npm run test:frontend
npm run typecheck
npm run lint
python -m pytest analytics  # or: cd analytics; .\.venv\Scripts\python.exe -m pytest -q
```

Coverage reports are written to `backend/coverage/` and `frontend/coverage/`.

Backend integration tests create and migrate `insurecore_test`, then reseed per suite. They expect
Postgres and Redis to be reachable (see `.env`).

## API documentation

- OpenAPI 3.1 spec: [`docs/openapi.yaml`](docs/openapi.yaml)
- Postman collection: [`docs/postman/InsureCore.postman_collection.json`](docs/postman/InsureCore.postman_collection.json)
  (import, set `baseUrl`, run `Auth > Login (admin)` to populate `{{token}}`)

## Docker stack

The Compose file runs Postgres, Redis, the API, the worker, analytics, the sandbox payment service
and the frontend. Migrations and seeding run as one-shot `tools`-profile jobs; Caddy and MinIO are
optional `proxy` / `s3` profiles.

```bash
docker compose config                 # validate
docker compose --profile tools run --rm migrate
docker compose --profile tools run --rm seed     # demo data only, destructive
docker compose up -d --build
docker compose ps
```

Services: API `http://localhost:4000`, web `http://localhost:3000`, analytics
`http://localhost:8000`, sandbox `http://localhost:4010`.

TLS via Caddy:

```bash
docker compose --profile proxy up -d
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for configuration, migrations, database restriction,
backups/restore drills and monitoring.

## Engineering conventions

- **Server-side validation always.** Browser checks are UX only.
- **Money is Decimal** (`NUMERIC` in Postgres, decimal arithmetic in Python). No floats for persisted
  amounts.
- **Transactions + explicit concurrency control**; see
  [ADR 0002](docs/adr/0002-money-and-concurrency.md).
- **Idempotency keys** for retryable mutations and provider calls.
- **No secrets, stack traces or sensitive data** in git, logs or API responses.
- **Every feature ships with tests**: success, invalid input, authorization/boundary and a failure
  path.
- Conventional commits, phase-scoped.

## Documentation

- [Architecture](docs/architecture.md)
- [ER model](docs/er.md)
- [Data flows](docs/data-flow.md)
- [Assessment matrix](docs/ASSESSMENT-MATRIX.md)
- [Capstone exercise](docs/CAPSTONE.md)
- [Deployment notes](docs/DEPLOYMENT.md)
- [Migration checklist](docs/MIGRATION-CHECKLIST.md)
- [Limitations](docs/LIMITATIONS.md)
- ADRs: [API contract](docs/adr/0001-api-contract.md),
  [money & concurrency](docs/adr/0002-money-and-concurrency.md)

## License

Private demonstration project. Synthetic data only; not for production insurance use.
