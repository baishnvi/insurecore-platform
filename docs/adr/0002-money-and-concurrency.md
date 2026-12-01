# ADR 0002: Decimal money, transactions and idempotency

- Status: Accepted
- Date: 2026-12-01

## Context

Insurance premium calculation, endorsements, claim decisions and payouts are financial operations.
Floating point, partial writes, retries and concurrent staff actions can produce incorrect balances
or double payments.

## Decision

### Money

- Persist money as PostgreSQL `NUMERIC(14,2)` and rates/factors as `NUMERIC(9,6)`.
- In Node, handle money as a decimal library value or canonical string at boundaries; never use
  binary floating point for persisted amounts. The Python engine uses `decimal.Decimal` with
  explicit rounding (`ROUND_HALF_UP` to 2 dp).
- Amounts carry an explicit currency; the demo uses a single currency (`USD`) and validates it.
- Round only at defined boundaries and store the unrounded calculation inputs in
  `premium_components.calc_basis` for reproducibility.

### Transactions

- Multi-step writes (quote acceptance, policy issue, endorsement, renewal, claim decision, appeal,
  settlement) run in one `BEGIN ... COMMIT` transaction with explicit isolation (`READ COMMITTED`
  plus row locks).
- `SELECT ... FOR UPDATE` locks the aggregate root (`policies`, `claims`, `settlements`) before
  checking state. Audit rows are inserted in the same transaction.
- Optimistic concurrency is exposed as `version`; clients may send `If-Match`. A mismatch returns
  `409 CONFLICT` and does not mutate state.

### Idempotency

- A database-backed idempotency table has unique `(actor_id, route, key)`.
- The stored request hash must match; reusing a key with a different payload returns `409`.
- In-progress duplicate requests return `409 REQUEST_IN_PROGRESS` (or wait on the row lock), never
  execute twice.
- Settlement uses a unique `claim_id` and a provider-level idempotency key; payments have a partial
  unique index for successful rows. Webhooks are deduplicated by provider event ID.
- BullMQ jobs use deterministic IDs and idempotent handlers (`ON CONFLICT DO NOTHING` or
  compare-and-set). Failed jobs are recorded with attempt count and a sanitized error code.

## Consequences

- Some endpoints return `202` when a provider call is ambiguous (timeout), with a reconciliation
  job. The UI must poll or subscribe rather than assume success.
- Integration tests must cover concurrent approvals and replayed settlement requests.
- Every transaction path needs an audit event and request ID correlation.

## Failure injection (capstone preview)

See `docs/CAPSTONE.md` (Phase 12) for a reproducible double-approval/double-payout scenario,
log inspection steps, root cause and the regression tests that lock the fix in place.
