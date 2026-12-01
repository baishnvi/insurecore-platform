# Data Model (target)

Phase 1 defines the target model below. Phase 2 materializes it as versioned SQL migrations, with
constraints and indexes reviewed against the migration checklist. Money columns are
`NUMERIC(14,2)` (or `NUMERIC(18,4)` for rates) and are represented as Decimal/string in application
code — never JavaScript `number` for persisted money.

## Entity relationship diagram

```mermaid
erDiagram
    USERS ||--o{ USER_ROLES : has
    ROLES ||--o{ USER_ROLES : grants
    USERS ||--o{ REFRESH_TOKENS : owns
    USERS ||--o{ AUDIT_EVENTS : acts_in
    USERS ||--o{ QUOTES : requests
    USERS ||--o{ POLICIES : holds

    PRODUCTS ||--o{ PRODUCT_VERSIONS : versions
    PRODUCT_VERSIONS ||--o{ COVERAGES : includes
    PRODUCT_VERSIONS ||--o{ RATE_TABLES : prices
    PRODUCT_VERSIONS ||--o{ RULE_VERSIONS : governed_by
    PRODUCTS ||--o{ QUOTES : priced_from
    PRODUCT_VERSIONS ||--o{ QUOTES : snapshot_of

    QUOTES ||--o{ QUOTE_COVERAGES : selects
    COVERAGES ||--o{ QUOTE_COVERAGES : chosen
    QUOTES ||--o{ QUOTE_DECISIONS : assessed_by
    QUOTES ||--o| POLICIES : converts_to

    POLICIES ||--o{ POLICY_VERSIONS : revisions
    POLICIES ||--o{ INSURED_PARTIES : covers
    POLICIES ||--o{ PREMIUM_COMPONENTS : priced_as
    POLICIES ||--o{ ENDORSEMENTS : amended_by
    POLICIES ||--o{ RENEWALS : renewed_by
    POLICIES ||--o{ CLAIMS : files

    CLAIMS ||--o{ CLAIM_EVENTS : transitions
    CLAIMS ||--o{ CLAIM_DOCUMENTS : evidence
    CLAIMS ||--o{ CLAIM_DECISIONS : decided_by
    CLAIMS ||--o{ APPEALS : appealed
    CLAIMS ||--o| SETTLEMENTS : settles
    SETTLEMENTS ||--o{ PAYMENTS : pays
    CLAIM_DECISIONS ||--o{ APPEALS : challenged_by

    DOCUMENTS ||--o{ CLAIM_DOCUMENTS : linked
    DOCUMENTS ||--o{ POLICY_DOCUMENTS : linked
    DOCUMENTS ||--o{ DOCUMENT_ACCESS_LOG : accessed

    JOBS ||--o{ JOB_ATTEMPTS : retries
    IDEMPOTENCY_KEYS ||--o{ AUDIT_EVENTS : correlates
```

## Core tables and key constraints

### Identity and access

| Table | Key columns | Constraints / indexes |
| --- | --- | --- |
| `users` | `id uuid pk`, `email citext unique`, `password_hash`, `status`, `version` | partial unique on lower(email); status check |
| `roles` | `code unique` | fixed role codes: policyholder, agent, underwriter, claims_officer, finance_officer, admin |
| `user_roles` | `(user_id, role_id)` | unique pair; FK cascade on user delete (soft delete preferred) |
| `refresh_tokens` | `id`, `user_id`, `token_hash unique`, `family_id`, `expires_at`, `revoked_at`, `replaced_by` | index `(user_id, family_id)`; only hash stored |
| `password_resets` | `token_hash unique`, `user_id`, `expires_at`, `used_at` | single-use |

### Product and underwriting

| Table | Key columns | Constraints / indexes |
| --- | --- | --- |
| `products` | `id`, `code unique`, `name`, `status`, `created_at` | status enum; soft archive |
| `product_versions` | `id`, `product_id`, `version`, `effective_from`, `effective_to` | unique `(product_id, version)`; date range check; exclusion constraint prevents overlaps (Phase 2) |
| `coverages` | `id`, `product_version_id`, `code`, `limit_amount numeric(14,2)`, `deductible numeric(14,2)`, `exclusions jsonb` | unique `(product_version_id, code)`; limits >= 0 |
| `rule_versions` | `id`, `product_id`, `version`, `config jsonb`, `effective_from`, `checksum` | immutable rows; unique `(product_id, version)` |
| `quotes` | `id`, `quote_number unique`, `customer_id`, `product_version_id`, `status`, `risk_snapshot jsonb`, `premium_total numeric(14,2)`, `rule_version_id`, `valid_until`, `version` | index `(customer_id, created_at desc)`; status check |
| `quote_coverages` | `(quote_id, coverage_id)`, `selected_limit`, `premium_share` | unique pair; FK restrict |
| `quote_decisions` | `id`, `quote_id`, `decision`, `reason_codes text[]`, `decided_by`, `created_at` | index `(quote_id, created_at desc)`; immutable |

### Policy lifecycle

| Table | Key columns | Constraints / indexes |
| --- | --- | --- |
| `policies` | `id`, `policy_number unique`, `customer_id`, `product_version_id`, `status`, `effective_from`, `effective_to`, `current_version`, `version` | check `effective_to > effective_from`; index `(customer_id, status)` |
| `policy_versions` | `id`, `policy_id`, `version`, `premium_total`, `coverage_snapshot jsonb`, `effective_from`, `effective_to`, `created_by` | unique `(policy_id, version)`; immutable |
| `insured_parties` | `id`, `policy_id`, `full_name`, `date_of_birth`, `relationship`, `identity_ref` | PII encrypted; index `(policy_id)` |
| `premium_components` | `id`, `policy_version_id`, `code`, `amount numeric(14,2)`, `calc_basis jsonb` | sum must reconcile with premium_total (service assertion) |
| `endorsements` | `id`, `policy_id`, `type`, `effective_date`, `status`, `delta_premium numeric(14,2)`, `idempotency_key unique` | one active endorsement per policy per effective date |
| `renewals` | `id`, `policy_id`, `renewal_date`, `quoted_premium`, `status`, `new_policy_id` | unique `(policy_id, renewal_date)` |

### Claims, assessment and settlement

| Table | Key columns | Constraints / indexes |
| --- | --- | --- |
| `claims` | `id`, `claim_number unique`, `policy_id`, `claimant_id`, `status`, `incident_at`, `reported_at`, `claimed_amount numeric(14,2)`, `reserve_amount`, `current_decision_id`, `version`, `assigned_to` | index `(status, created_at)`; partial unique `(policy_id, incident_at, claimed_amount)` for duplicate detection? (Phase 5 decides; explicit duplicate link instead) |
| `claim_events` | `id`, `claim_id`, `event_type`, `from_status`, `to_status`, `actor_id`, `request_id`, `payload jsonb`, `created_at` | append-only; index `(claim_id, created_at)` |
| `claim_documents` | `(claim_id, document_id)`, `document_type`, `status` | unique pair; document must be owned by claimant/policy |
| `documents` | `id`, `owner_id`, `storage_key unique`, `sha256`, `mime_type`, `size_bytes`, `scan_status`, `created_at` | size/mime checks; no public URL column |
| `document_access_log` | `id`, `document_id`, `actor_id`, `action`, `ip_hash`, `created_at` | append-only |
| `claim_decisions` | `id`, `claim_id`, `version`, `decision`, `approved_amount`, `deductible_applied`, `reason_codes`, `notes`, `decided_by`, `decided_at`, `superseded_by` | unique `(claim_id, version)`; only one non-superseded decision per claim |
| `appeals` | `id`, `claim_id`, `decision_id`, `grounds`, `status`, `submitted_by`, `reviewer_id`, `outcome`, `created_at` | unique `(claim_id, decision_id)`; appeal window checked |
| `settlements` | `id`, `claim_id unique`, `decision_id unique`, `amount numeric(14,2)`, `status`, `idempotency_key unique`, `approved_by`, `paid_at` | amount > 0; amount <= approved amount |
| `payments` | `id`, `settlement_id`, `provider`, `provider_ref unique`, `amount`, `status`, `idempotency_key unique` | one successful payment per settlement (partial unique) |

### Cross-cutting

| Table | Purpose |
| --- | --- |
| `audit_events` | Append-only `(id, occurred_at, actor_id, actor_role, action, resource_type, resource_id, request_id, before_hash, after_hash, metadata jsonb)`. No update/delete grants. |
| `idempotency_keys` | `(user_id, route, key)` unique, `request_hash`, `status`, `response_status`, `response_body`, `expires_at`. |
| `jobs` | BullMQ mirror for operational visibility: queue, job_id unique, status, attempts, last_error_code, next_retry_at. |
| `job_attempts` | One row per attempt; sanitized error info and duration. |
| `outbox_events` | Transactional outbox for reliable event publication (documents scanned, claim decided). |

## Index and integrity strategy

- Every foreign key has an index on the referencing column unless covered by a composite unique.
- List endpoints get covering indexes matching `(scope_column, status, created_at desc)`.
- Partial unique indexes enforce business uniqueness that only applies to active rows, e.g.
  `UNIQUE (claim_id) WHERE superseded_by IS NULL` for the live decision, and
  `UNIQUE (settlement_id) WHERE status = 'succeeded'` for payments.
- `CHECK` constraints enforce non-negative money, valid date ranges, status enums and currency codes.
- `updated_at` triggers are avoided in favour of explicit application writes inside transactions so
  audit correlation stays exact.
- Deletion is soft (`archived_at`) for products and users; claims, decisions and audit history are
  never deleted.

## Retention and sensitive data

| Data | Handling |
| --- | --- |
| Passwords | Argon2id; never logged |
| Refresh tokens | SHA-256 hash only; rotation + family revocation |
| Identity/bank references | Application-level encryption (KMS key in real deployment); masked in lists |
| Documents | Private bucket, server-side encryption, malware scan status, signed URL TTL <= 5 min |
| Audit events | Retained for the life of the policy + 7 years (synthetic demo: retained indefinitely) |
| Backups | Encrypted; restore drill script documented in Phase 11 |
