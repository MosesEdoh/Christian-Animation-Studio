import { pool } from "./index";

// Additive, repeatable migration for the credit ledger. Creates only what is missing.
try {
  await pool.query(`
    BEGIN;
    CREATE TABLE IF NOT EXISTS credit_ledger (
      id serial PRIMARY KEY,
      user_id text NOT NULL,
      delta integer NOT NULL,
      kind text NOT NULL,
      job_id integer,
      reference text NOT NULL CONSTRAINT credit_ledger_reference_unique UNIQUE,
      note text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS credit_ledger_user_id ON credit_ledger (user_id, id);
    CREATE INDEX IF NOT EXISTS credit_ledger_job_id ON credit_ledger (job_id);
    CREATE INDEX IF NOT EXISTS generation_jobs_user_created ON generation_jobs (user_id, created_at);
    COMMIT;
  `);
} finally {
  await pool.end();
}
