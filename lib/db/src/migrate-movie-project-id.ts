import { pool } from "./index";

// Development setup only, never API startup or a production build hook.
// Nullable with no default: older movies get their project when the configured
// legacy owner first opens the studio (see api-server lib/projectAccess.ts).
try {
  await pool.query("ALTER TABLE studio_exports ADD COLUMN IF NOT EXISTS project_id integer");
} finally {
  await pool.end();
}
