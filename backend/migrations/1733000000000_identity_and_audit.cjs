/* eslint-disable */
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE EXTENSION IF NOT EXISTS citext;
    CREATE EXTENSION IF NOT EXISTS btree_gist;

    CREATE TABLE users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email citext NOT NULL,
      password_hash text NOT NULL,
      full_name text NOT NULL,
      status text NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'disabled')),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      version integer NOT NULL DEFAULT 1 CHECK (version > 0)
    );
    CREATE UNIQUE INDEX users_email_unique ON users (email);
    CREATE INDEX users_status_idx ON users (status);

    CREATE TABLE roles (
      code text PRIMARY KEY,
      description text NOT NULL
    );

    INSERT INTO roles (code, description) VALUES
      ('policyholder', 'Customer who owns policies and files claims'),
      ('agent', 'Sells products and manages customer quotes'),
      ('underwriter', 'Reviews referred quotes and eligibility'),
      ('claims_officer', 'Reviews evidence and records claim decisions'),
      ('finance_officer', 'Queues settlements and reconciles payments'),
      ('admin', 'Platform administration, audit and reporting')
    ON CONFLICT (code) DO NOTHING;

    CREATE TABLE user_roles (
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_code text NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
      granted_at timestamptz NOT NULL DEFAULT now(),
      granted_by uuid REFERENCES users(id),
      PRIMARY KEY (user_id, role_code)
    );
    CREATE INDEX user_roles_role_idx ON user_roles (role_code);

    CREATE TABLE refresh_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      family_id uuid NOT NULL,
      token_hash text NOT NULL,
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      replaced_by_token_id uuid REFERENCES refresh_tokens(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      created_ip_hash text,
      user_agent text
    );
    CREATE UNIQUE INDEX refresh_tokens_hash_unique ON refresh_tokens (token_hash);
    CREATE INDEX refresh_tokens_user_family_idx ON refresh_tokens (user_id, family_id);
    CREATE INDEX refresh_tokens_expiry_idx ON refresh_tokens (expires_at)
      WHERE revoked_at IS NULL;

    CREATE TABLE customer_profiles (
      user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      phone text,
      date_of_birth date,
      national_id_encrypted text,
      bank_account_encrypted text,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE idempotency_keys (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      route text NOT NULL,
      idem_key text NOT NULL,
      request_hash text NOT NULL,
      status text NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'completed', 'failed')),
      response_status integer,
      response_body jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours'
    );
    CREATE UNIQUE INDEX idempotency_actor_route_key_unique
      ON idempotency_keys (actor_id, route, idem_key);
    CREATE INDEX idempotency_expiry_idx ON idempotency_keys (expires_at);

    CREATE TABLE audit_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      occurred_at timestamptz NOT NULL DEFAULT now(),
      actor_id uuid REFERENCES users(id),
      actor_role text,
      action text NOT NULL,
      resource_type text NOT NULL,
      resource_id text,
      request_id text,
      before_hash text,
      after_hash text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      prev_hash text,
      event_hash text NOT NULL
    );
    CREATE INDEX audit_events_occurred_idx ON audit_events (occurred_at DESC);
    CREATE INDEX audit_events_resource_idx ON audit_events (resource_type, resource_id, occurred_at DESC);
    CREATE INDEX audit_events_actor_idx ON audit_events (actor_id, occurred_at DESC);

    CREATE OR REPLACE FUNCTION prevent_audit_mutation()
    RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'audit_events is append-only';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER audit_events_no_update
      BEFORE UPDATE ON audit_events
      FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();
    CREATE TRIGGER audit_events_no_delete
      BEFORE DELETE ON audit_events
      FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

    CREATE TABLE webhook_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      provider text NOT NULL,
      event_id text NOT NULL,
      event_type text NOT NULL,
      payload jsonb NOT NULL,
      processed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX webhook_events_provider_event_unique
      ON webhook_events (provider, event_id);

    CREATE TABLE jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      queue text NOT NULL,
      job_id text NOT NULL,
      status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'active', 'completed', 'failed', 'dead')),
      attempts integer NOT NULL DEFAULT 0,
      max_attempts integer NOT NULL DEFAULT 3,
      last_error_code text,
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX jobs_queue_job_unique ON jobs (queue, job_id);

    CREATE TABLE job_attempts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      job_pk uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      attempt integer NOT NULL,
      status text NOT NULL CHECK (status IN ('completed', 'failed')),
      duration_ms integer,
      error_code text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX job_attempts_job_idx ON job_attempts (job_pk, attempt);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS job_attempts;
    DROP TABLE IF EXISTS jobs;
    DROP TABLE IF EXISTS webhook_events;
    DROP TABLE IF EXISTS audit_events;
    DROP FUNCTION IF EXISTS prevent_audit_mutation();
    DROP TABLE IF EXISTS idempotency_keys;
    DROP TABLE IF EXISTS customer_profiles;
    DROP TABLE IF EXISTS refresh_tokens;
    DROP TABLE IF EXISTS user_roles;
    DROP TABLE IF EXISTS roles;
    DROP TABLE IF EXISTS users;
  `);
};
