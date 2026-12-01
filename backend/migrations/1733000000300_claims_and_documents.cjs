/* eslint-disable */
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE claims (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      claim_number text NOT NULL UNIQUE,
      policy_id uuid NOT NULL REFERENCES policies(id) ON DELETE RESTRICT,
      claimant_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      status text NOT NULL DEFAULT 'submitted'
        CHECK (status IN (
          'submitted', 'information_requested', 'under_review', 'approved',
          'partially_approved', 'rejected', 'appealed', 'settlement_pending',
          'settled', 'withdrawn'
        )),
      incident_at date NOT NULL,
      reported_at timestamptz NOT NULL DEFAULT now(),
      claim_type text NOT NULL,
      claimed_amount numeric(14,2) NOT NULL CHECK (claimed_amount > 0),
      approved_amount numeric(14,2),
      currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
      description text NOT NULL,
      duplicate_of_claim_id uuid REFERENCES claims(id) ON DELETE SET NULL,
      assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
      current_decision_id uuid,
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT claims_incident_not_future CHECK (incident_at <= CURRENT_DATE)
    );
    CREATE INDEX claims_policy_idx ON claims (policy_id, created_at DESC);
    CREATE INDEX claims_claimant_idx ON claims (claimant_id, created_at DESC);
    CREATE INDEX claims_status_idx ON claims (status, created_at DESC);
    CREATE INDEX claims_assigned_idx ON claims (assigned_to, status);

    CREATE TABLE claim_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      claim_id uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
      event_type text NOT NULL,
      from_status text,
      to_status text,
      actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
      request_id text,
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX claim_events_claim_idx ON claim_events (claim_id, created_at);

    CREATE TABLE documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      storage_provider text NOT NULL DEFAULT 'local'
        CHECK (storage_provider IN ('local', 's3')),
      storage_key text NOT NULL UNIQUE,
      original_name text NOT NULL,
      mime_type text NOT NULL,
      size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
      sha256 text NOT NULL,
      scan_status text NOT NULL DEFAULT 'pending'
        CHECK (scan_status IN ('pending', 'clean', 'infected', 'failed')),
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    );
    CREATE INDEX documents_owner_idx ON documents (owner_id, created_at DESC);

    CREATE TABLE claim_documents (
      claim_id uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
      document_type text NOT NULL,
      status text NOT NULL DEFAULT 'attached'
        CHECK (status IN ('attached', 'accepted', 'rejected')),
      linked_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (claim_id, document_id)
    );
    CREATE INDEX claim_documents_document_idx ON claim_documents (document_id);

    CREATE TABLE document_access_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
      action text NOT NULL,
      request_id text,
      ip_hash text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX document_access_document_idx ON document_access_log (document_id, created_at DESC);

    CREATE TABLE claim_decisions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      claim_id uuid NOT NULL REFERENCES claims(id) ON DELETE RESTRICT,
      version integer NOT NULL CHECK (version > 0),
      decision text NOT NULL CHECK (decision IN ('approved', 'partially_approved', 'rejected')),
      approved_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (approved_amount >= 0),
      deductible_applied numeric(14,2) NOT NULL DEFAULT 0 CHECK (deductible_applied >= 0),
      reason_codes text[] NOT NULL DEFAULT '{}',
      notes text,
      decided_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      decided_at timestamptz NOT NULL DEFAULT now(),
      superseded_by uuid REFERENCES claim_decisions(id),
      CONSTRAINT claim_decisions_version_unique UNIQUE (claim_id, version)
    );
    CREATE UNIQUE INDEX claim_decisions_live_unique ON claim_decisions (claim_id) WHERE superseded_by IS NULL;
    CREATE INDEX claim_decisions_claim_idx ON claim_decisions (claim_id, decided_at DESC);

    CREATE TABLE appeals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      claim_id uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
      decision_id uuid NOT NULL REFERENCES claim_decisions(id) ON DELETE RESTRICT,
      grounds text NOT NULL,
      status text NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted', 'under_review', 'upheld', 'overturned', 'withdrawn')),
      submitted_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      reviewer_id uuid REFERENCES users(id) ON DELETE SET NULL,
      outcome_notes text,
      created_at timestamptz NOT NULL DEFAULT now(),
      decided_at timestamptz,
      CONSTRAINT appeals_one_per_decision UNIQUE (claim_id, decision_id)
    );
    CREATE INDEX appeals_claim_idx ON appeals (claim_id, created_at DESC);
    CREATE INDEX appeals_status_idx ON appeals (status, created_at);

    ALTER TABLE claims
      ADD CONSTRAINT claims_current_decision_fk
      FOREIGN KEY (current_decision_id) REFERENCES claim_decisions(id) ON DELETE SET NULL;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE claims DROP CONSTRAINT IF EXISTS claims_current_decision_fk;
    DROP TABLE IF EXISTS appeals;
    DROP TABLE IF EXISTS claim_decisions;
    DROP TABLE IF EXISTS document_access_log;
    DROP TABLE IF EXISTS claim_documents;
    DROP TABLE IF EXISTS documents;
    DROP TABLE IF EXISTS claim_events;
    DROP TABLE IF EXISTS claims;
  `);
};
