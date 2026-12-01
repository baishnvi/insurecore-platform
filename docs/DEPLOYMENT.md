# Deployment notes

This is a reference deployment for the synthetic InsureCore demo. It is deliberately small, runs on
one host, and makes the security-sensitive choices explicit. Nothing here is a substitute for a real
insurer's change management, key custody or regulatory controls.

## 1. Topology

```
            ┌──────────────┐
  :443 ───▶ │  Caddy (TLS) │
            └──────┬───────┘
              ┌────┴─────┐
        /api/*│          │ everything else
              ▼          ▼
        ┌──────────┐  ┌───────────────┐
        │  api     │  │  frontend     │
        │ Express  │  │  Next.js      │
        └───┬──┬───┘  └───────────────┘
            │  │
   ┌────────┘  └───────────┐
   ▼                       ▼
┌────────────┐      ┌──────────────┐      ┌──────────────┐
│ PostgreSQL │      │    Redis     │◀────▶│   worker     │
│  17        │      │  (BullMQ)    │      │  queue jobs  │
└────────────┘      └──────────────┘      └──────────────┘
   ▲
   │ read-only role/connection
┌──────────────┐        ┌──────────────────┐
│  analytics   │        │ sandbox payments │
│  FastAPI     │        │  (HMAC webhooks) │
└──────────────┘        └──────────────────┘
```

- **api** — Express business API under `/api/v1`; `/health` and `/ready` unversioned.
- **worker** — BullMQ consumer for document scanning / completeness re-checks. Safe to run N replicas;
  jobs are idempotent and recorded in `jobs` / `job_attempts`.
- **analytics** — FastAPI. Holds **no write credentials**; only computes pricing and read-only
  reports. It never approves or pays a claim.
- **sandbox** — local payment/identity/notification mock with signed webhooks. Replace with a real
  provider in production.
- **frontend** — Next.js standalone server, server-rendered shells only; all data comes from the API.

## 2. Required configuration

Copy `.env.example` to `.env` on the host (never commit it) and replace every `replace-me` value.

| Variable | Notes |
| --- | --- |
| `POSTGRES_PASSWORD` | Required; compose refuses to start without it |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | ≥ 32 random chars, different from each other |
| `ENCRYPTION_KEY` | AES-256-GCM key material for sensitive profile fields |
| `DOCUMENT_SIGNING_SECRET` | Signs download grants |
| `ANALYTICS_SERVICE_TOKEN` | Shared secret for backend → analytics |
| `PAYMENT_WEBHOOK_SECRET` | HMAC secret for provider callbacks |
| `CORS_ORIGIN` | Exact web origin(s); no wildcard with credentials |
| `AUTH_COOKIE_SECURE` | `true` behind HTTPS |
| `STORAGE_DRIVER` | `local` or `s3` |
| `CADDY_DOMAIN`, `CADDY_EMAIL` | Domain for automatic TLS |

Generate secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

## 3. First deploy

```bash
cp .env.example .env        # fill in secrets
docker compose build
docker compose up -d postgres redis
docker compose run --rm migrate        # node dist/db/migrate.js up
docker compose run --rm seed           # demo data only; destructive, never on real data
docker compose up -d
docker compose ps
```

Smoke test:

```bash
curl -fsS http://localhost:4000/health
curl -fsS http://localhost:4000/ready
curl -fsS http://localhost:8000/health          # analytics
```

With the `proxy` profile, only Caddy is published and TLS is terminated there:

```bash
docker compose --profile proxy up -d
curl -fsS https://$CADDY_DOMAIN/health
```

## 4. Migrations

- Migrations are forward-only in normal operation; every migration still ships a working `down`.
- Run them as a one-shot job before rolling the API (`docker compose run --rm migrate`).
- Use expand/contract for destructive changes; see `docs/MIGRATION-CHECKLIST.md`.
- The API refuses to start if a required environment variable is invalid (fail fast, no secret
  values in the error).

## 5. Database access restriction

- The application connects as `insurecore` (read/write, no superuser).
- Analytics uses a separate connection configured `SET TRANSACTION READ ONLY` on every report and
  should use a dedicated `insurecore_reader` role granted only `SELECT` on reporting tables:

  ```sql
  CREATE ROLE insurecore_reader LOGIN PASSWORD '...';
  GRANT CONNECT ON DATABASE insurecore TO insurecore_reader;
  GRANT USAGE ON SCHEMA public TO insurecore_reader;
  GRANT SELECT ON policies, policy_versions, claims, claim_decisions, quotes,
                  settlements, payments, products, product_versions TO insurecore_reader;
  ```

- Postgres is published on loopback only (`127.0.0.1`) in compose. Do not expose 5432 publicly.

## 6. Document storage

- `STORAGE_DRIVER=local` writes under `STORAGE_ROOT` (bind-mounted volume) — fine for the demo.
- `STORAGE_DRIVER=s3` uses the S3 adapter against MinIO/AWS. Keep the bucket private; downloads go
  through the API, which checks authorization and writes a `document_access_log` row.
- Uploads are hashed (SHA-256) and scanned asynchronously. `clean` is required before a claim leaves
  `information_requested`. Rejected/quarantined files are never served.

## 7. TLS and headers

- Caddy obtains and renews certificates automatically for `CADDY_DOMAIN`.
- The API sets Helmet headers, a strict CORS allow-list and body size limits.
- The frontend sets `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY` and a
  restrictive `Permissions-Policy`.
- Refresh cookies are `HttpOnly`, `SameSite=Strict`, `Secure` in production.

## 8. Logs and monitoring

- Structured JSON logs (pino) with request id, route, status and latency. Sensitive fields
  (`authorization`, cookies, passwords, tokens, national id, bank account) are redacted.
- Ship stdout/stderr to your log platform; do not write logs to files inside containers.
- Minimal alerts:
  - `/ready` not 200 for 2 minutes;
  - 5xx rate above 1%;
  - `payments` stuck in `processing` > 15 minutes;
  - audit chain verification `valid=false`;
  - queue depth or dead-letter growth;
  - disk usage on the Postgres volume.
- The API handles `SIGTERM`: stops accepting connections, drains in-flight requests, closes the pool
  and Redis, then exits. Give it a 30s grace period.

## 9. Backups and restore drill

Scripts live in `infra/backups/` (`backup.sh` / `restore.sh`, plus PowerShell equivalents).

```bash
./infra/backups/backup.sh                 # writes infra/backups/insurecore-<ts>.sql.gz + .sha256
BACKUP_ENCRYPTION_PASSPHRASE=... ./infra/backups/backup.sh   # adds .gpg (AES-256)
./infra/backups/restore.sh infra/backups/insurecore-<ts>.sql.gz
```

Recommended drill (quarterly, on a scratch host):

1. Restore the latest dump into a fresh database.
2. Run migrations (should be a no-op) and start the API against it.
3. Verify `GET /audit/verify` returns `valid: true` and spot-check a settled claim.
4. Record restore time (RTO) and the backup age (RPO) in the runbook.

Keep encrypted backups off-host in object storage with lifecycle rules; verify checksums after copy.

## 10. Scaling notes

- API and worker are stateless; scale horizontally behind Caddy. Sessions use DB-backed refresh
  tokens, so no sticky sessions are needed.
- Analytics is stateless and read-only; scale with the API if pricing is hot.
- Postgres is the single writer. Watch connection counts; use a pooler (PgBouncer) before running
  many API replicas.
- Redis is required for the queue. With `QUEUE_ENABLED=false`, uploads stay `pending` until a worker
  scans them.

## 11. Production gaps (honest list)

- Sandbox payment/identity/notification adapters must be replaced with real, contracted providers.
- No WAF, DDoS protection or secrets manager is included; use the platform's.
- No multi-region failover or point-in-time recovery automation is shipped.
- Regulatory reporting, multi-currency and tax withholding are out of scope.
- See `docs/LIMITATIONS.md` for the full list.
