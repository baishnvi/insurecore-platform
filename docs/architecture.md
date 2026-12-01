# InsureCore Architecture

Status: Phase 1 scaffold. The diagrams below describe the target architecture; boxes marked
`Phase 2+` are not implemented yet and are tracked in [ASSESSMENT-MATRIX.md](./ASSESSMENT-MATRIX.md).

InsureCore is a digital insurance policy, underwriting and claims management platform. All data is
synthetic. The platform is a modular monorepo with one authoritative business API and a separate
read-only analytics service.

## 1. System context

```mermaid
flowchart LR
    PH[Policyholder]
    AG[Agent]
    UW[Underwriter]
    CO[Claims officer]
    FO[Finance officer]
    AD[Admin]

    subgraph InsureCore
        WEB[Next.js web app]
        API[Express business API]
        AN[FastAPI analytics]
        WK[Document / job worker]
        DB[(PostgreSQL)]
        RD[(Redis + BullMQ)]
        OBJ[(Object storage)]
    end

    PAY[Payment sandbox]
    IDV[Identity verification mock]
    NOT[Email / SMS sandbox]

    PH & AG & UW & CO & FO & AD --> WEB
    WEB -->|HTTPS JSON /api/v1| API
    API --> DB
    API --> RD
    WK --> RD
    WK --> DB
    WK --> OBJ
    API --> OBJ
    API --> PAY
    API --> IDV
    WK --> NOT
    AN -->|read-only SQL| DB
    AD -->|reports| AN
```

Trust boundaries:

- The browser is untrusted. Every rule is re-checked server-side.
- The analytics service is read-only and can never approve, reject, price or pay anything.
- Staff access is role-based **and** record-scoped (e.g. a claims officer only sees assigned claims
  unless holding an elevated role).
- Object storage is private; documents are served through short-lived signed URLs after an
  authorization check, never by public bucket URL.

## 2. Container view (target)

```mermaid
flowchart TB
    subgraph Edge
        CADDY[Caddy/Nginx TLS reverse proxy]
    end

    subgraph Frontend
        NEXT[Next.js 16 App Router]
        TQ[TanStack Query]
        ZODF[Zod client contracts]
        NEXT --> TQ --> ZODF
    end

    subgraph API["Business API (Node/Express/TS)"]
        MW[Request ID · Helmet · CORS · JSON limits]
        AUTH[AuthN · refresh rotation · revocation]
        RBAC[RBAC + record-level policy]
        ROUTES[Quotes · Policies · Claims · Settlement]
        SVC[Domain services]
        REPO[Repositories / SQL]
        AUD[Append-only audit writer]
        JOBS[BullMQ producers]
        MW --> AUTH --> RBAC --> ROUTES --> SVC --> REPO
        SVC --> AUD
        SVC --> JOBS
    end

    subgraph Data
        PG[(PostgreSQL 17)]
        REDIS[(Redis 7)]
        MINIO[(S3-compatible object storage)]
    end

    subgraph Async
        WORKER[Document worker]
        QUEUE[[BullMQ queues]]
        REDIS --> QUEUE
        WORKER --> QUEUE
    end

    subgraph Analytics["Analytics (Python/FastAPI)"]
        FASTAPI[Read-only risk & claims reports]
    end

    CADDY --> NEXT
    CADDY -->|/api| MW
    ZODF -->|fetch JSON| CADDY
    REPO --> PG
    JOBS --> REDIS
    WORKER --> PG
    WORKER --> MINIO
    SVC --> MINIO
    FASTAPI -->|SELECT only, read replica role| PG
```

## 3. Backend module layout (target)

```mermaid
flowchart LR
    HTTP[HTTP layer<br/>routes, schemas, middleware]
    APP[Application services<br/>use cases, transactions]
    DOM[Domain rules<br/>premium, eligibility, state machines]
    INFRA[Infrastructure<br/>Postgres, Redis, storage, providers]
    HTTP --> APP --> DOM
    APP --> INFRA
```

Planned modules, mirrored across backend routes, frontend pages and tests:

| Module | Responsibility | Key invariants |
| --- | --- | --- |
| auth | Login, refresh rotation, logout/revocation | Access token short-lived; refresh tokens hashed and single-use |
| products & coverage | Product catalogue, coverage limits, exclusions | Coverage belongs to a product version; historical quotes keep snapshots |
| quotes | Intake, eligibility, premium calculation | Server-calculated premium only; rule version recorded |
| policies | Issue, endorse, renew | Effective dates; no overlapping active policy for the same risk |
| claims | Intake, evidence, completeness, assignment | One active decision per claim version |
| assessment | Review, approve/reject, appeal | Separation of duties; immutable decision history |
| settlement | Payout requests and reconciliation | Idempotency key + unique constraint; never pay twice |
| documents | Upload, metadata, signed access | Private storage; authorization on every read |
| audit | Immutable event history | Append-only; no update/delete path |
| analytics | Read-only aggregation | No write access; no automated decisions |

## 4. Authentication and authorization flow

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant W as Next.js
    participant A as Express API
    participant D as PostgreSQL

    U->>W: Submit credentials
    W->>A: POST /api/v1/auth/login
    A->>D: Load user + role assignments
    A->>A: Verify Argon2id hash, check account status
    A->>D: Insert refresh token (hash, family, expiry)
    A-->>W: Access JWT (15m) + refresh cookie (HttpOnly)
    W->>A: GET /api/v1/claims (Bearer access)
    A->>A: Verify signature, issuer, audience, expiry
    A->>A: RBAC action check + record-level filter
    A-->>W: Only authorized records
    W->>A: POST /api/v1/auth/refresh
    A->>D: Rotate refresh token (row lock)
    alt token reused
        A->>D: Revoke entire token family
        A-->>W: 401 SESSION_REVOKED
    else valid
        A-->>W: New access + refresh pair
    end
```

Record-level rules are expressed as SQL predicates (not post-fetch filtering) so pagination totals
cannot leak the existence of other customers' records. Sensitive fields (identity numbers, bank
details) are encrypted-at-rest and redacted from logs and list responses for roles that do not need
them.

## 5. API contract

All business endpoints are versioned under `/api/v1`. Success and error envelopes are stable:

```json
{
  "data": { "...": "resource or list" },
  "meta": { "requestId": "01J...", "page": 1, "pageSize": 20, "total": 42, "totalPages": 3 }
}
```

```json
{
  "error": {
    "code": "CLAIM_ALREADY_DECIDED",
    "message": "Claim has already been approved",
    "details": [{ "path": "claimId", "message": "..." }],
    "requestId": "01J..."
  }
}
```

- `X-Request-Id` is accepted when it is a bounded safe token, otherwise regenerated; it is returned
  on every response and written to structured logs and audit events.
- Mutating endpoints accept `Idempotency-Key`; replays return the original result with
  `X-Idempotent-Replay: true`.
- Lists use `page`, `pageSize` (max 100), allow-listed filters and deterministic sort order.
- Errors never include stack traces, SQL, provider payloads or secrets.

## 6. Consistency and concurrency

| Concern | Mechanism |
| --- | --- |
| Multi-step writes (issue policy, settle claim) | Single PostgreSQL transaction; all-or-nothing |
| Concurrent claim decisions | `SELECT ... FOR UPDATE` on the claim row + version check + unique partial index on current decision |
| Double payout | `settlement.idempotency_key` unique + unique `(claim_id)` for successful settlement + provider idempotency key |
| Duplicate submissions/retries | Idempotency table keyed by `(user_id, route, key)` storing request hash and response |
| Quote/rule changes | Immutable rule versions; quotes pin `rule_version_id` |
| Lost updates | `version` column with optimistic `WHERE version = $n`; `409 CONFLICT` on mismatch |
| Job retries | Deterministic job IDs, idempotent handlers, attempts/backoff, dead-letter record with recovery notes |

These choices are expanded in [ADR 0002](./adr/0002-money-and-concurrency.md).

## 7. Observability and operations

- Structured JSON logs (pino) with request ID, user ID (not email), route, status and latency.
- `/api/v1/health` = liveness (process up); `/api/v1/ready` = readiness (dependency probes).
- Graceful shutdown: stop accepting connections, close HTTP, drain queues/pools with a 10s cap.
- Audit events are append-only and queryable by actor, resource, action and request ID.
- Job failures are persisted with attempt count, sanitized error code and a documented replay path.
- Analytics endpoints expose volumes, processing time percentiles and anomaly indicators, never
  individual automated decisions.

## 8. Phase status

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Scaffold, tooling, diagrams, compose skeleton | Complete |
| 2 | Schema, migrations, seed | Planned |
| 3 | Auth, RBAC, audit | Planned |
| 4 | Premium engine + analytics | Planned |
| 5 | Claims workflow | Planned |
| 6 | Integrations | Planned |
| 7 | Frontend portals | Planned |
| 8 | Docker stack | Planned |
| 9 | Governance + CI/CD | Planned |
| 10 | OpenAPI + Postman | Planned |
| 11 | Deployment + backup/restore | Planned |
| 12 | Capstone docs + submission | Planned |
