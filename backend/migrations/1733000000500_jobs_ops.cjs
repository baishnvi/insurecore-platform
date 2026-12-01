/* eslint-disable */
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE jobs
      ADD COLUMN IF NOT EXISTS last_error text,
      ADD COLUMN IF NOT EXISTS completed_at timestamptz;

    ALTER TABLE job_attempts
      ADD COLUMN IF NOT EXISTS request_id text;

    CREATE INDEX IF NOT EXISTS jobs_status_idx ON jobs (status, created_at);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS jobs_status_idx;
    ALTER TABLE job_attempts DROP COLUMN IF EXISTS request_id;
    ALTER TABLE jobs
      DROP COLUMN IF EXISTS completed_at,
      DROP COLUMN IF EXISTS last_error;
  `);
};
