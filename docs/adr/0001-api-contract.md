# ADR 0001: Server-authoritative API contract

- Status: Accepted
- Date: 2026-12-01

## Context

The platform is consumed by a Next.js app and will expose webhooks and integrations. We need stable,
predictable responses, traceability and a hard boundary between browser validation and business
rules.

## Decision

1. All business endpoints live under `/api/v1` and return one of two envelopes: `{ data, meta }` or
   `{ error: { code, message, details?, requestId } }`.
2. Every request receives a bounded, safe `X-Request-Id`; it is recorded in logs and in audit
   events. Unsafe caller values are replaced.
3. Zod schemas validate all request bodies, params and query strings at the HTTP boundary. Domain
   services re-validate invariants that depend on database state (effective dates, status
   transitions, limits).
4. The client never sends authoritative money or eligibility. Premiums are recalculated server-side
   from a pinned rule version.
5. Errors map to stable machine codes (`NOT_FOUND`, `VALIDATION_ERROR`, `CLAIM_ALREADY_DECIDED`,
   ...). Stack traces, SQL and provider payloads are never returned.
6. Mutating routes support `Idempotency-Key`; replay returns the original status/body with
   `X-Idempotent-Replay: true`.
7. Pagination uses `page` and `pageSize` (max 100) with deterministic sort; filters are
   allow-listed. Authorization predicates are applied in SQL before counting.

## Consequences

- Frontend error handling can switch on `error.code` rather than strings.
- Every new endpoint needs request validation, an authorization test and an error-path test.
- Contract changes require an OpenAPI update and (for breaking changes) a new API version.

## Alternatives considered

- tRPC: rejected because external integrations and staff tooling need a language-agnostic contract.
- Ad-hoc per-route response shapes: rejected for auditability and client complexity.
- Client-computed premiums: rejected outright; unsafe and un-auditable.
