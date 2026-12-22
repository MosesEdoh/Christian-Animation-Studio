import { index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const GENERATION_JOB_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export type GenerationJobStatus = typeof GENERATION_JOB_STATUSES[number];

export type GenerationJobOutput = {
  objectPath: string;
  contentType: string;
};

// One row per image or video request, for every provider. The model registry
// in the API server decides which provider runs it; the row records the
// provider chosen at submission so a job is never silently re-routed.
export const generationJobsTable = pgTable("generation_jobs", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").unique(),
  userId: text("user_id"),
  kind: text("kind", { enum: ["image", "video"] }).notNull(),
  model: text("model").notNull(),
  provider: text("provider").notNull(),
  status: text("status", { enum: GENERATION_JOB_STATUSES }).notNull().default("queued"),
  params: jsonb("params").$type<Record<string, unknown>>().notNull(),
  outputs: jsonb("outputs").$type<GenerationJobOutput[]>().notNull().default([]),
  costCredits: integer("cost_credits").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  // Earliest time a worker may claim the job; pushed back after a retryable
  // provider error such as a quota limit.
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("generation_jobs_status_id").on(table.status, table.id),
  index("generation_jobs_user_created").on(table.userId, table.createdAt),
]);

export type GenerationJob = typeof generationJobsTable.$inferSelect;
