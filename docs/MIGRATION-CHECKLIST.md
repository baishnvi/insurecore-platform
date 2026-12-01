# Migration checklist

Use this every time a schema migration is added.

1. **Forward and back.** The migration has an `up` and a `down` that actually restores the previous
   shape. Run `npm run migrate:down --workspace backend` then `npm run migrate --workspace backend`
   locally.
2. **Expand / contract.** Destructive changes are split into expand (add nullable column, backfill),
   migrate (switch reads/writes) and contract (drop) releases. Never drop a column in the same release
   that stops writing it.
3. **Locking.** Check the lock a statement takes on a large table. Add indexes concurrently, add
   constraints `NOT VALID` then `VALIDATE CONSTRAINT`.
4. **Constraints carry the invariant.** Uniqueness that prevents double payment, double decision or
   duplicate endorsements lives in the database, not only in application code.
5. **Money columns** are `NUMERIC(14,2)` (or wider) with an explicit `CHECK (amount >= 0)`.
6. **Timestamps** are `timestamptz` and default to `now()`.
7. **Seed parity.** `npm run seed --workspace backend` still succeeds after the migration.
8. **Tests.** Integration tests run against a freshly migrated `insurecore_test`.
9. **Rollback plan.** Note the rollback command and any data-loss risk in the PR.
