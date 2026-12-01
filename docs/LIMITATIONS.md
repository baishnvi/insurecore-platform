# Limitations

This is a synthetic demonstration platform, not a real insurer. The list below is deliberately
honest and reflects the delivered state of all 12 phases.

## Environment

- All personal, policy, claim and payment data is generated. Any resemblance to real people or
  policies is coincidental.
- Payment, identity verification, email/SMS and object storage integrations target local sandbox
  mocks. No live provider credentials are used or required.
- Premium rules and underwriting policy are illustrative and must not be used for real pricing.
- The platform is designed for a single region/currency (`USD`) in the demo. Multi-currency,
  tax-withholding and regulatory filing are out of scope.

## Delivered scope

- PostgreSQL schema, forward/back migrations and destructive-but-explicit seed data are implemented.
- JWT access tokens, rotating refresh tokens with family revocation, RBAC and record-level
  authorization are implemented for every route.
- Quote → underwrite → issue → endorse → renew, and claim → complete → assign → decide → appeal →
  settle → pay are implemented end to end.
- The frontend is a role-aware portal (dashboard, products, quotes, policies, claims, underwriting,
  finance, admin) backed by a typed API client; unauthenticated visitors see the marketing page.
- Analytics exposes `/pricing/quote` plus read-only `/reports/portfolio|claims|underwriting` and
  never approves or pays anything.
- Docker Compose runs the API, worker, analytics, sandbox provider, frontend, Postgres and Redis,
  with optional `tools`, `proxy` (Caddy TLS) and `s3` (MinIO) profiles.
- OpenAPI 3.1 (`docs/openapi.yaml`), a Postman collection and GitHub Actions CI are included.

## Security and operational boundaries

- TLS termination, encrypted backup scripts and restore drills are provided for the demo
  (`docs/DEPLOYMENT.md`, `infra/backups/`); the default local stack runs over HTTP on loopback.
- Malware scanning of uploaded documents is simulated by a worker job. A production deployment
  needs a real scanner and immutable storage policies.
- Rate limiting covers auth endpoints and general API traffic in-process; a production edge should
  also enforce it at the reverse proxy.
- Analytics is documented to use a read-only database role; the compose demo connects with the same
  application role unless you create `insurecore_reader` as described in the deployment notes.
- Eventual consistency: analytics reports compute on read and may lag operational tables while a
  transaction is in flight.
- Soft-deleted users and archived products remain in the database for audit reasons; a production
  retention policy and legal hold process are required.
- The audit log is an append-only hash chain inside Postgres. It detects tampering but does not
  prevent a database superuser from rewriting the whole chain; ship the head hash off-host in
  production.

## Capstone scope

The injected-failure exercise (double approval / double payout, webhook replay, concurrent payout)
is implemented and documented in `docs/CAPSTONE.md`, with integration tests asserting both the
user-facing error and the database row counts.

## Not production-ready

- Sandbox payment/identity/notification adapters must be replaced with contracted providers.
- No WAF, DDoS protection, secrets manager, multi-region failover or automated PITR is shipped.
- Regulatory reporting, tax withholding and multi-currency pricing are out of scope.
