# Pull request

## Summary

<!-- What changed and why, in two or three sentences. -->

## Phase / assessment area

<!-- e.g. Phase 5 — claims workflow; Assessment #7 -->

## Checklist

- [ ] Server-side validation added or reused (Zod / Pydantic / DB constraint).
- [ ] Money handled as Decimal (`NUMERIC`, decimal strings) — no floats.
- [ ] Multi-step writes run in a transaction; concurrency control documented.
- [ ] New mutations are idempotent or explicitly documented as non-idempotent.
- [ ] Authorization: role check **and** record-level check where relevant.
- [ ] Errors use the standard envelope and leak no stack traces or secrets.
- [ ] Tests cover success, invalid input, authorization/boundary and one failure path.
- [ ] `npm run typecheck`, `npm run lint`, `npm test` and `python -m pytest analytics` pass.
- [ ] Docs updated (`docs/`, OpenAPI, Postman) when the contract changes.
- [ ] No secrets, real personal data or large binaries committed.

## Verification

<!-- Commands run and their result. Attach screenshots only for UI. -->
