# Assessment Matrix

Maps the 14 assessment areas to deliverables, phases and evidence. Updated at the end of each phase.

| # | Assessment | Phase | Primary artifacts | Verification |
| --- | --- | --- | --- | --- |
| 1 | Frontend portals (policyholder, agent quote, underwriter, claims review, upload, admin reports) | 7 | `frontend/src/app/**`, component tests, Playwright e2e | RTL + Playwright specs |
| 2 | Backend APIs (quotes, policy issue, renewal, endorsement, claims, evidence, assessment, appeal, settlement) | 3, 5 | `backend/src/routes/**`, service tests | Supertest integration suites |
| 3 | Database (products, coverage, policies, premiums, parties, claims, documents, decisions, payments, immutable audit) | 2 | `backend/migrations/**`, `backend/src/db/**` | Migration up/down, constraint tests |
| 4 | Access security (RBAC, record-level, document permissions, sensitive fields, approvals) | 3, 5 | auth/RBAC middleware, policy tests, audit | Matrix tests for each role; negative tests |
| 5 | Python premium & eligibility engine | 4 | `analytics/app/pricing/**` | pytest + sample I/O + benchmark |
| 6 | FastAPI claims analytics | 4 | `analytics/app/reports/**` | pytest on synthetic fixtures, no-write tests |
| 7 | Claims workflow engine | 5 | claim state machine, assignment, appeals, settlement | State-transition + idempotency tests |
| 8 | Integrations (payment, storage, identity, email/SMS, webhooks) | 6 | `backend/src/integrations/**`, mock servers | Signature, retry, timeout, idempotency tests |
| 9 | Docker stack (API, analytics, worker, Postgres, Redis, frontend) | 8 | Dockerfiles, `docker-compose.yml`, healthchecks | `docker compose config`, stack smoke test |
| 10 | Git governance | 9 | PR template, CODEOWNERS, branch protection docs, migration checklist | Repository files + documented rules |
| 11 | CI/CD | 9 | `.github/workflows/**` | Workflow lint, dry-run evidence |
| 12 | Claims & policy testing (expiry, boundaries, duplicates, concurrency, payout idempotency, doc auth) | 5, 12 | integration/e2e suites | Explicit test names in coverage report |
| 13 | API docs (OpenAPI + Postman) | 10 | `docs/openapi.yaml`, `docs/postman/**` | Schema validation, collection run |
| 14 | Deployment (TLS proxy, storage, DB restriction, encrypted backups, monitoring, restore drill) | 11 | `infra/**`, deployment notes, restore script | Backup/restore drill output |

## Engineering rules coverage

| Rule | Where enforced |
| --- | --- |
| Server-side validation always | Zod at API boundary + DB constraints + domain checks |
| DB transactions for multi-step operations | Application services; documented in ADR 0002 |
| Concurrency control documented | `docs/architecture.md` §6, `docs/adr/0002-money-and-concurrency.md` |
| Consistent response + error format | `backend/src/http/errors.ts`, `backend/src/http/respond.ts` |
| Pagination, filtering, request IDs, versioning | `/api/v1`, response helpers, request ID middleware |
| No secrets in git | `.env.example` only; `.gitignore` excludes `.env*` |
| Retry-safe/idempotent jobs with recovery | Phase 5/6 queue design + dead-letter records |
| `/health`, `/ready`, structured logs, graceful shutdown | Implemented in Phase 1 |
| No stack traces / sensitive data | Central error handler + pino redaction |
| Decimal money | ADR 0002; schema types; engine Decimal |
| Every feature tested | Per-phase checklist in PR template |
