# Data Flows

All flows are synthetic. Amounts are decimals end-to-end. Every state change writes an audit event
in the same database transaction.

## 1. Quote to policy

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer / Agent
    participant W as Next.js
    participant A as Express API
    participant P as Premium engine
    participant D as PostgreSQL
    participant Q as Queue

    C->>W: Choose product, coverages, risk details
    W->>A: POST /api/v1/quotes (Idempotency-Key)
    A->>A: Zod validation + auth + record scope
    A->>D: Load active product version, coverages, rule version
    A->>P: Calculate premium (Decimal, effective dates, exclusions)
    P-->>A: Premium breakdown + eligibility result + rule version
    alt ineligible
        A->>D: Persist quote as declined + reason codes + audit
        A-->>W: 201 with declined decision (no premium)
    else eligible
        A->>D: BEGIN; insert quote, coverages, decision, audit; COMMIT
        A->>Q: Enqueue quote notification (job id = quote id)
        A-->>W: 201 quote with premium breakdown
    end
    C->>A: POST /api/v1/quotes/{id}/accept
    A->>D: SELECT quote FOR UPDATE; verify validity + status
    A->>D: BEGIN; create policy + version + premium components + audit; COMMIT
    A-->>W: 201 policy + policy number
```

**Invariant:** premium is recalculated and compared with the stored quote inside the acceptance
transaction. A client-supplied premium is ignored and rejected as a validation error.

## 2. Endorsement and renewal

```mermaid
sequenceDiagram
    autonumber
    actor C as Policyholder / Agent
    participant A as API
    participant D as PostgreSQL

    C->>A: POST /policies/{id}/endorsements (effective date, change)
    A->>D: SELECT policy FOR UPDATE
    A->>A: Validate status, effective date within policy, no duplicate endorsement
    A->>A: Recalculate delta premium for the remaining term
    A->>D: BEGIN; insert endorsement + policy version + premium components + audit; COMMIT
    A-->>C: Endorsement applied, new version

    Note over A,D: Renewal uses the same row lock and a unique (policy_id, renewal_date).
    Note over A,D: Expired policies cannot be endorsed or renewed retroactively.
```

## 3. Claim lifecycle and assessment

```mermaid
stateDiagram-v2
    [*] --> Submitted: claimant submits claim
    Submitted --> CompletenessCheck: system validates policy, dates, coverage
    CompletenessCheck --> InformationRequested: documents missing
    InformationRequested --> CompletenessCheck: claimant uploads evidence
    CompletenessCheck --> Rejected: outside policy / exclusion / duplicate
    CompletenessCheck --> UnderReview: assigned to claims officer
    UnderReview --> UnderReview: request more evidence
    UnderReview --> Approved: decision recorded
    UnderReview --> PartiallyApproved: decision recorded
    UnderReview --> Rejected: decision recorded
    Approved --> SettlementPending: finance queues payout
    PartiallyApproved --> SettlementPending: finance queues payout
    SettlementPending --> Settled: payment provider confirms
    Rejected --> Appealed: within appeal window
    Approved --> Appealed: within appeal window
    Appealed --> UnderReview: new reviewer, new decision version
    Settled --> [*]
```

Rules enforced in Phase 5:

- A claim is only reviewable when linked to a policy that was active on the incident date and when
  the incident type is covered and not excluded.
- Duplicate claims are detected by policy + incident date + amount + claimant with an explicit
  duplicate link; they cannot be approved.
- Each decision writes `claim_decisions(version=n)` and supersedes the prior live decision in the
  same transaction. Unique partial indexes guarantee one live decision.
- Approval, rejection and settlement are separate permissions. The deciding officer cannot pay.
- Settlement requires `decision = approved` or `partially_approved`, a positive amount not greater
  than the approved amount, and a unique idempotency key.

## 4. Idempotent settlement and webhook handling

```mermaid
sequenceDiagram
    autonumber
    participant F as Finance officer
    participant A as API
    participant D as PostgreSQL
    participant PP as Payment sandbox
    participant H as Webhook handler

    F->>A: POST /claims/{id}/settlement (Idempotency-Key: k1)
    A->>D: BEGIN; lock claim + decision; verify approved amount
    A->>D: INSERT settlement (claim_id unique, key k1)
    A->>D: INSERT payment (status=pending, provider key=k1)
    A->>D: COMMIT
    A->>PP: POST /payments (Idempotency-Key: k1, timeout 5s)
    alt provider timeout
        A->>D: mark payment unknown + job payment.reconcile (retry)
        A-->>F: 202 accepted for reconciliation
    else success
        PP-->>A: provider_ref
        A->>D: payment succeeded + audit
        A-->>F: 200 settled
    end
    Note over F,A: Retry with same key returns original result, header X-Idempotent-Replay: true

    PP->>H: webhook (signature, event id)
    H->>H: Verify HMAC signature + timestamp tolerance
    H->>D: INSERT webhook_event (event_id unique) ON CONFLICT DO NOTHING
    alt already processed
        H-->>PP: 200 duplicate ignored
    else new
        H->>D: transactionally update payment/settlement + audit
        H-->>PP: 200
    end
```

## 5. Document upload and secure access

```mermaid
sequenceDiagram
    autonumber
    actor C as Claimant / Officer
    participant W as Next.js
    participant A as API
    participant S as Object storage
    participant Q as BullMQ
    participant K as Document worker

    C->>W: Select evidence file
    W->>A: POST /documents/presign (type, size, sha256)
    A->>A: Validate mime/size, ownership, claim access
    A->>S: Create short-lived PUT URL (private bucket)
    A-->>W: Signed upload URL + document id
    W->>S: PUT file directly
    W->>A: POST /documents/{id}/complete
    A->>A: Verify object exists, size and hash
    A->>Q: Enqueue scan job (job id = document id)
    A-->>W: 202 processing
    K->>S: Download, malware scan, checksum
    K->>A: Mark clean/rejected (idempotent)
    C->>A: GET /documents/{id}/download
    A->>A: RBAC + record-level access check
    A->>S: Signed GET URL (TTL 5 min)
    A->>A: Append document_access_log + audit
    A-->>C: 302/JSON signed URL
```

## 6. Audit and analytics flow

```mermaid
flowchart LR
    TX[Business transaction] --> AE[(audit_events appended)]
    TX --> OB[(outbox_events)]
    OB --> JOB[BullMQ analytics sync]
    JOB --> VIEW[(analytics read views)]
    VIEW --> API[FastAPI /reports/*]
    AE --> MON[Audit monitoring alerts]
    MON -->|suspicious pattern| ADM[Admin review]
```

- The analytics service connects with a read-only role and only queries curated views.
- Analytics never writes back to claims or underwriting tables and never auto-decides.
- Audit monitoring flags e.g. repeated failed decisions, after-hours approvals, settlement amount
  mismatches and access to many unrelated documents.
