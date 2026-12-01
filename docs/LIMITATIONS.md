# Limitations

This is a synthetic demonstration platform, not a real insurer. The list below is deliberately
honest and will be updated each phase.

## Environment

- All personal, policy, claim and payment data is generated. Any resemblance to real people or
  policies is coincidental.
- Payment, identity verification, email/SMS and object storage integrations target local sandbox
  mocks. No live provider credentials are used or required.
- Premium rules and underwriting policy are illustrative and must not be used for real pricing.
- The platform is designed for a single region/currency (`USD`) in the demo. Multi-currency,
  tax-withholding and regulatory filing are out of scope.

## Phase 1 status

- PostgreSQL schema, migrations and seed data are not implemented yet (Phase 2).
- Authentication, refresh revocation and RBAC are not implemented yet (Phase 3).
- Claims workflow, appeals and settlement are not implemented yet (Phase 5).
- Frontend is a single marketing/status page. Role portals, forms and data fetching arrive in
  Phase 7.
- Analytics currently exposes only `/health` and `/ready`. Premium and claims reports arrive in
  Phase 4.
- Docker Compose is a skeleton: it builds the three services and wires Postgres/Redis, but migrations
  and the document worker are added in Phases 2 and 8.
- OpenAPI/Postman artifacts and CI workflows arrive in Phases 9 and 10.

## Security and operational boundaries

- TLS termination, encrypted backup drills and audit monitoring are documented in Phase 11; until
  then the local stack runs over HTTP on loopback.
- Malware scanning of uploaded documents will be simulated. A production deployment needs a real
  scanner and immutable storage policies.
- Rate limiting is planned at the reverse proxy and API layer; Phase 1 only sets strict body size
  limits, CORS and security headers.
- Analytics reads use a dedicated read-only database role in later phases. Until then, no analytics
  database access exists.
- Eventual consistency: analytics reports may lag operational tables by the outbox/job interval.
- Soft-deleted users and archived products remain in the database for audit reasons; a production
  retention policy and legal hold process are required.

## Capstone scope

The injected-failure exercise (double approval / double payout) is completed in Phase 12 with
`docs/CAPSTONE.md`. Before that phase, the relevant invariants are described in ADR 0002 but not yet
fully enforced, because the claims tables and endpoints do not exist.
