/* eslint-disable */
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE products (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      code text NOT NULL UNIQUE,
      name text NOT NULL,
      description text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'archived')),
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE product_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      version integer NOT NULL CHECK (version > 0),
      effective_from date NOT NULL,
      effective_to date NOT NULL,
      status text NOT NULL DEFAULT 'active'
        CHECK (status IN ('draft', 'active', 'retired')),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT product_versions_dates CHECK (effective_to > effective_from),
      CONSTRAINT product_versions_unique UNIQUE (product_id, version),
      CONSTRAINT product_versions_no_overlap EXCLUDE USING gist (
        product_id WITH =,
        daterange(effective_from, effective_to, '[]') WITH &&
      )
    );
    CREATE INDEX product_versions_product_idx ON product_versions (product_id, effective_from DESC);

    CREATE TABLE coverages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      product_version_id uuid NOT NULL REFERENCES product_versions(id) ON DELETE CASCADE,
      code text NOT NULL,
      name text NOT NULL,
      limit_amount numeric(14,2) NOT NULL CHECK (limit_amount > 0),
      deductible numeric(14,2) NOT NULL DEFAULT 0 CHECK (deductible >= 0),
      rate numeric(9,6) NOT NULL CHECK (rate >= 0),
      exclusions jsonb NOT NULL DEFAULT '[]'::jsonb,
      required boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT coverages_unique UNIQUE (product_version_id, code)
    );

    CREATE TABLE rule_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      version integer NOT NULL CHECK (version > 0),
      config jsonb NOT NULL,
      checksum text NOT NULL,
      effective_from date NOT NULL,
      effective_to date NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rule_versions_dates CHECK (effective_to > effective_from),
      CONSTRAINT rule_versions_unique UNIQUE (product_id, version)
    );
    CREATE INDEX rule_versions_product_idx ON rule_versions (product_id, effective_from DESC);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS rule_versions;
    DROP TABLE IF EXISTS coverages;
    DROP TABLE IF EXISTS product_versions;
    DROP TABLE IF EXISTS products;
  `);
};
