import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const CREDIT_ENTRY_KINDS = ["grant", "purchase", "charge", "refund", "adjustment"] as const;

// Append-only: a creator's balance is the sum of their entries, so every credit
// can be traced. `reference` is unique, which makes each event count only once.
export const creditLedgerTable = pgTable("credit_ledger", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  delta: integer("delta").notNull(),
  kind: text("kind", { enum: CREDIT_ENTRY_KINDS }).notNull(),
  jobId: integer("job_id"),
  reference: text("reference").notNull().unique(),
  note: text("note").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("credit_ledger_user_id").on(table.userId, table.id),
  index("credit_ledger_job_id").on(table.jobId),
]);

export type CreditEntry = typeof creditLedgerTable.$inferSelect;
