/* eslint-disable */
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE settlements (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      claim_id uuid NOT NULL UNIQUE REFERENCES claims(id) ON DELETE RESTRICT,
      decision_id uuid NOT NULL UNIQUE REFERENCES claim_decisions(id) ON DELETE RESTRICT,
      amount numeric(14,2) NOT NULL CHECK (amount > 0),
      currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
      status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'paid', 'failed')),
      idempotency_key text NOT NULL UNIQUE,
      approved_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      paid_at timestamptz
    );
    CREATE INDEX settlements_status_idx ON settlements (status, created_at DESC);

    CREATE TABLE payments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      settlement_id uuid NOT NULL REFERENCES settlements(id) ON DELETE RESTRICT,
      provider text NOT NULL,
      provider_ref text,
      amount numeric(14,2) NOT NULL CHECK (amount > 0),
      currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
      status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'succeeded', 'failed', 'unknown')),
      idempotency_key text NOT NULL UNIQUE,
      failure_code text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX payments_provider_ref_unique ON payments (provider, provider_ref)
      WHERE provider_ref IS NOT NULL;
    CREATE UNIQUE INDEX payments_one_success_per_settlement ON payments (settlement_id)
      WHERE status = 'succeeded';

    CREATE OR REPLACE FUNCTION set_updated_at()
    RETURNS trigger AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER quotes_set_updated_at BEFORE UPDATE ON quotes
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER policies_set_updated_at BEFORE UPDATE ON policies
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER claims_set_updated_at BEFORE UPDATE ON claims
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER settlements_set_updated_at BEFORE UPDATE ON settlements
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER payments_set_updated_at BEFORE UPDATE ON payments
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS payments;
    DROP TABLE IF EXISTS settlements;
    DROP TRIGGER IF EXISTS payments_set_updated_at ON payments;
    DROP TRIGGER IF EXISTS settlements_set_updated_at ON settlements;
    DROP TRIGGER IF EXISTS claims_set_updated_at ON claims;
    DROP TRIGGER IF EXISTS policies_set_updated_at ON policies;
    DROP TRIGGER IF EXISTS quotes_set_updated_at ON quotes;
    DROP TRIGGER IF EXISTS users_set_updated_at ON users;
    DROP FUNCTION IF EXISTS set_updated_at() CASCADE;
  `);
};
