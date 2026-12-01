/* eslint-disable */
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE quotes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      quote_number text NOT NULL UNIQUE,
      customer_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      product_version_id uuid NOT NULL REFERENCES product_versions(id) ON DELETE RESTRICT,
      rule_version_id uuid NOT NULL REFERENCES rule_versions(id) ON DELETE RESTRICT,
      status text NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'referred', 'quoted', 'declined', 'accepted', 'expired')),
      risk_snapshot jsonb NOT NULL,
      effective_from date NOT NULL,
      effective_to date NOT NULL,
      premium_total numeric(14,2),
      pricing_breakdown jsonb NOT NULL DEFAULT '[]'::jsonb,
      decision_reasons text[] NOT NULL DEFAULT '{}',
      currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
      valid_until timestamptz NOT NULL,
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT quotes_dates CHECK (effective_to > effective_from)
    );
    CREATE INDEX quotes_customer_idx ON quotes (customer_id, created_at DESC);
    CREATE INDEX quotes_created_by_idx ON quotes (created_by, created_at DESC);
    CREATE INDEX quotes_status_idx ON quotes (status, created_at DESC);

    CREATE TABLE quote_coverages (
      quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
      coverage_id uuid NOT NULL REFERENCES coverages(id) ON DELETE RESTRICT,
      selected_limit numeric(14,2) NOT NULL CHECK (selected_limit > 0),
      deductible numeric(14,2) NOT NULL CHECK (deductible >= 0),
      premium_share numeric(14,2) NOT NULL CHECK (premium_share >= 0),
      PRIMARY KEY (quote_id, coverage_id)
    );

    CREATE TABLE quote_decisions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
      decision text NOT NULL CHECK (decision IN ('approve', 'decline', 'refer')),
      reason_codes text[] NOT NULL DEFAULT '{}',
      notes text,
      decided_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX quote_decisions_quote_idx ON quote_decisions (quote_id, created_at DESC);

    CREATE TABLE policies (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      policy_number text NOT NULL UNIQUE,
      quote_id uuid NOT NULL UNIQUE REFERENCES quotes(id) ON DELETE RESTRICT,
      customer_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      product_version_id uuid NOT NULL REFERENCES product_versions(id) ON DELETE RESTRICT,
      rule_version_id uuid NOT NULL REFERENCES rule_versions(id) ON DELETE RESTRICT,
      risk_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
      status text NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'expired', 'cancelled')),
      effective_from date NOT NULL,
      effective_to date NOT NULL,
      premium_total numeric(14,2) NOT NULL CHECK (premium_total >= 0),
      currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
      current_version integer NOT NULL DEFAULT 1 CHECK (current_version > 0),
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT policies_dates CHECK (effective_to > effective_from)
    );
    CREATE INDEX policies_customer_idx ON policies (customer_id, status, created_at DESC);
    CREATE INDEX policies_status_idx ON policies (status, effective_to);

    CREATE TABLE policy_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      policy_id uuid NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
      version integer NOT NULL CHECK (version > 0),
      premium_total numeric(14,2) NOT NULL CHECK (premium_total >= 0),
      coverage_snapshot jsonb NOT NULL,
      effective_from date NOT NULL,
      effective_to date NOT NULL,
      created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT policy_versions_unique UNIQUE (policy_id, version)
    );

    CREATE TABLE insured_parties (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      policy_id uuid NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
      full_name text NOT NULL,
      date_of_birth date,
      relationship text NOT NULL DEFAULT 'self',
      identity_ref_encrypted text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX insured_parties_policy_idx ON insured_parties (policy_id);

    CREATE TABLE premium_components (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      policy_version_id uuid NOT NULL REFERENCES policy_versions(id) ON DELETE CASCADE,
      code text NOT NULL,
      amount numeric(14,2) NOT NULL,
      calc_basis jsonb NOT NULL DEFAULT '{}'::jsonb,
      CONSTRAINT premium_components_unique UNIQUE (policy_version_id, code)
    );

    CREATE TABLE endorsements (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      policy_id uuid NOT NULL REFERENCES policies(id) ON DELETE RESTRICT,
      type text NOT NULL CHECK (type IN ('coverage_change', 'party_change', 'address_change')),
      effective_date date NOT NULL,
      status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'failed')),
      delta_premium numeric(14,2) NOT NULL DEFAULT 0,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      idempotency_key text NOT NULL,
      created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT endorsements_idempotency_unique UNIQUE (idempotency_key)
    );
    CREATE INDEX endorsements_policy_idx ON endorsements (policy_id, created_at DESC);

    CREATE TABLE renewals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      policy_id uuid NOT NULL REFERENCES policies(id) ON DELETE RESTRICT,
      renewal_date date NOT NULL,
      quoted_premium numeric(14,2) NOT NULL CHECK (quoted_premium >= 0),
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
      new_policy_id uuid REFERENCES policies(id) ON DELETE SET NULL,
      idempotency_key text NOT NULL,
      created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT renewals_unique UNIQUE (policy_id, renewal_date),
      CONSTRAINT renewals_idempotency_unique UNIQUE (idempotency_key)
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS renewals;
    DROP TABLE IF EXISTS endorsements;
    DROP TABLE IF EXISTS premium_components;
    DROP TABLE IF EXISTS insured_parties;
    DROP TABLE IF EXISTS policy_versions;
    DROP TABLE IF EXISTS policies;
    DROP TABLE IF EXISTS quote_decisions;
    DROP TABLE IF EXISTS quote_coverages;
    DROP TABLE IF EXISTS quotes;
  `);
};
