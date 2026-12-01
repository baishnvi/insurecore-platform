# Capstone — injected failure: double approval and double payout

**Scope.** Prove that a claim can never be approved twice into a live decision and that a claim can
never be paid twice, even when a client retries, races two requests, or an attacker replays a webhook.
Everything below is enforced server-side; the browser is never trusted.

**Status.** Implemented and covered by integration tests (backend `62/62`, analytics `21/21`,
frontend Vitest suites green). Synthetic data only.

---

## 1. The failure we inject

A finance or claims user (or a buggy retry loop) attempts, on the same claim:

1. **Double approval** — record a second live `approved` decision after one already exists.
2. **Double settlement** — create a second settlement for the same approved decision.
3. **Double payout** — send the payout request twice (same or different idempotency key).
4. **Webhook replay** — deliver the payment provider's success callback twice, or forge it.
5. **Concurrency** — fire two payouts at the same instant so neither sees the other's write.

## 2. Defence in depth

| Layer | Mechanism | Where |
| --- | --- | --- |
| Domain state machine | A claim version can hold **one live decision**; a new decision supersedes the old one and cannot be `approved` twice for the same version | `backend/src/domain/claims.ts` |
| Database constraint | Partial unique index on the live decision per claim version | `backend/migrations/**` |
| Settlement cardinality | One settlement per approved decision, and the amount must equal the approved amount exactly (Decimal comparison) | `backend/src/domain/settlements.ts` |
| Payment cardinality | Unique partial index `payments_one_success_per_settlement` — at most one successful payment per settlement | migrations |
| Provider reference uniqueness | Unique `(provider, provider_ref)` so a provider event maps to exactly one payment | migrations |
| Idempotency store | `Idempotency-Key` is recorded with the request fingerprint and replay-safe response, inside the same transaction | `backend/src/http/idempotency.ts`, `idempotency_keys` table |
| Row locking | Payout reads the settlement `FOR UPDATE` in a fixed lock order before writing the payment | `backend/src/domain/settlements.ts` |
| Webhook authenticity | HMAC-SHA256 over the **raw** body (`t=<unix>,v1=<hex>`), mounted before the JSON parser; event ids deduplicated in `webhook_events` | `backend/src/routes/webhooks.ts`, `backend/src/sandbox` |
| Authorization | Only `finance_officer`/`admin` may create settlements; payout requires the finance role; original claim decider cannot review the appeal | RBAC + record checks |
| Audit | Every transition appends a hash-chained audit event; tampering is detectable | `backend/src/audit/**` |

### Why both application checks *and* constraints

Application checks make the failure a clean `409` with a stable error code. Constraints make the
invariant true even if a future code path forgets a check, a job retries, or two processes race. The
tests assert the user-facing error **and** the row counts, so a passing test means the database itself
refused the second write.

## 3. Reproducing it

Prerequisites: the local stack from the README (Postgres, Redis, API, analytics) and seeded data.
Either use the Postman collection in `docs/postman/`, or the commands below.

```bash
# 0. Sign in as finance and capture the token
curl -s -X POST http://localhost:4100/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"finance@insurecore.test","password":"InsureCore!2026"}'
```

Then, against an `approved` claim id (`{{claimId}}`):

```bash
# 1. First settlement succeeds
curl -i -X POST "http://localhost:4100/api/v1/claims/$CLAIM_ID/settlements" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: settlement-$(uuidgen)"

# 2. Second settlement is refused
curl -i -X POST "http://localhost:4100/api/v1/claims/$CLAIM_ID/settlements" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: settlement-$(uuidgen)"
# => 409 SETTLEMENT_NOT_ALLOWED

# 3. First payout succeeds
curl -i -X POST "http://localhost:4100/api/v1/claims/$CLAIM_ID/settlements/$SETTLEMENT_ID/pay" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: payout-$(uuidgen)"

# 4. Replay with the same settlement is refused / returns the recorded result
curl -i -X POST "http://localhost:4100/api/v1/claims/$CLAIM_ID/settlements/$SETTLEMENT_ID/pay" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: payout-$(uuidgen)"
```

### Concurrent payout (the interesting one)

Fire two payout requests at the same time for the same settlement. Expected: exactly **one** `200`
with a payment, one `409` (or an idempotent replay of the first result), and exactly **one** row in
`payments` with `status = 'succeeded'`.

```sql
SELECT count(*) FROM payments WHERE settlement_id = $1 AND status = 'succeeded';
-- always 1
```

## 4. Automated evidence

From `backend/tests/settlements.test.ts`:

- `creates one settlement per approved claim and replays the same key` — second create is refused;
  same idempotency key returns the first settlement.
- `pays a settlement once, records the exact amount and replays safely` — asserts the stored payment
  amount equals the settlement amount and a retry does not add a row.
- `converges concurrent payouts on exactly one successful payment` — runs payouts concurrently and
  asserts a single successful payment (the unique index plus `FOR UPDATE` lock).
- `applies a signed payment webhook once and rejects forged callbacks` — replay is deduplicated;
  a forged signature is a `401` and writes nothing.
- `only allows finance to create or list settlements` / `rejects payment without the finance role` —
  authorization boundary.

From `backend/tests/claims.test.ts`:

- `decides a reviewed claim once, applying the policy deductible` — the approved amount is
  `17000.00` on a `18000.00` claim with a `1000.00` deductible, computed with Decimal.
- `requires a reason code when rejecting a claim` — decisions cannot be recorded without reasons.
- `rejects a duplicate claim for the same incident and amount`.

From `backend/tests/documents-audit.test.ts`:

- `detects tampering with a recorded audit event` — the hash chain flags a modified row.

Run them:

```bash
npm test --workspace backend
```

## 5. What would still be needed for production

- Real payment provider with signed, timestamped webhooks and a reconciliation job.
- Outbox/idempotency TTL policy and monitoring on replay rates.
- Dead-letter handling and alerts for payouts that stay `processing` past an SLA.
- Segregation-of-duties attestation and periodic access reviews.
- Encrypted backups with a rehearsed restore (see `docs/DEPLOYMENT.md`).

## 6. Conclusion

The double-approval and double-payout failures are blocked by a state machine, a Decimal equality
check, database uniqueness constraints, row-level locks and replay-safe idempotency keys — each
independently sufficient to reject the second write. The tests exercise the happy path, the
authorization boundary, the duplicate attempt, the concurrent attempt and the webhook replay, so a
regression in any layer turns a specific test red.
