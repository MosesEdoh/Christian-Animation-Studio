import { pool } from "./index";

// Additive, repeatable migration for the shared generation job queue. It only
// creates objects that do not exist yet and never touches other studio data.
try {
  await pool.query(`
    BEGIN;
    CREATE TABLE IF NOT EXISTS generation_jobs (
      id serial PRIMARY KEY,
      request_id text UNIQUE,
      user_id text,
      kind text NOT NULL,
      model text NOT NULL,
      provider text NOT NULL,
      status text NOT NULL DEFAULT 'queued',
      params jsonb NOT NULL,
      outputs jsonb NOT NULL DEFAULT '[]'::jsonb,
      cost_credits integer NOT NULL DEFAULT 0,
      attempts integer NOT NULL DEFAULT 0,
      error text,
      available_at timestamptz NOT NULL DEFAULT now(),
      started_at timestamptz,
      completed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS generation_jobs_status_id ON generation_jobs (status, id);
    COMMIT;
  `);
} finally {
  await pool.end();
}
