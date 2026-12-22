/**
 * CREDITS AND LIMITS — what each creator may spend on AI generation.
 *
 * Limits always apply. Credits are charged only when CREDITS_ENFORCED=1, so the
 * studio can run before prices are chosen. A job is charged when it is accepted
 * and refunded if it fails, or if it is cancelled before the provider started.
 */
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { creditLedgerTable, db, generationJobsTable, type GenerationJob } from "@workspace/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = Pick<typeof db, "execute">;

export const creditsEnforced = () => process.env.CREDITS_ENFORCED === "1";

function wholeNumber(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a whole number, 0 or more.`);
  return value;
}

export function generationLimits() {
  return {
    concurrent: wholeNumber("GENERATION_MAX_ACTIVE", 3),
    perDay: wholeNumber("GENERATION_MAX_PER_DAY", 30),
    perMonth: wholeNumber("GENERATION_MAX_PER_MONTH", 300),
  };
}

export class GenerationNotAllowedError extends Error {
  constructor(message: string, readonly statusCode: 402 | 429) {
    super(message);
    this.name = "GenerationNotAllowedError";
  }
}

// Every spend by one creator runs one at a time, so two tabs cannot both spend
// the last credits or both take the last slot.
async function lockSpender(tx: Tx, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`credits:${userId}`}))`);
}

async function balanceOf(tx: Pick<typeof db, "select">, userId: string): Promise<number> {
  const [row] = await tx.select({ balance: sql`coalesce(sum(${creditLedgerTable.delta}), 0)`.mapWith(Number) })
    .from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId));
  return row?.balance ?? 0;
}

async function usageOf(tx: Pick<typeof db, "select">, userId: string) {
  const t = generationJobsTable;
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60_000);
  const [row] = await tx.select({
    active: sql`count(*) filter (where ${t.status} in ('queued', 'running'))`.mapWith(Number),
    today: sql`count(*) filter (where ${t.createdAt} >= now() - interval '24 hours')`.mapWith(Number),
    month: sql`count(*)`.mapWith(Number),
  }).from(t).where(and(eq(t.userId, userId), gte(t.createdAt, monthAgo)));
  return row ?? { active: 0, today: 0, month: 0 };
}

/** One-time welcome credits (SIGNUP_CREDITS); the unique reference stops repeats. */
async function grantWelcomeCredits(tx: Pick<typeof db, "insert">, userId: string) {
  const amount = wholeNumber("SIGNUP_CREDITS", 0);
  if (!creditsEnforced() || !amount) return;
  await tx.insert(creditLedgerTable)
    .values({ userId, delta: amount, kind: "grant", reference: `signup:${userId}`, note: "Welcome credits" })
    .onConflictDoNothing();
}

/**
 * Saves a job for this creator if their limits and balance allow it, charging it
 * in the same transaction. Returns undefined if the request ID is already used.
 */
export async function acceptGenerationJob(
  userId: string,
  values: Omit<typeof generationJobsTable.$inferInsert, "userId">,
): Promise<GenerationJob | undefined> {
  return db.transaction(async tx => {
    await lockSpender(tx, userId);
    if (values.requestId) {
      const [used] = await tx.select({ id: generationJobsTable.id }).from(generationJobsTable)
        .where(eq(generationJobsTable.requestId, values.requestId));
      if (used) return undefined;
    }
    const limits = generationLimits();
    const usage = await usageOf(tx, userId);
    if (usage.active >= limits.concurrent) {
      throw new GenerationNotAllowedError(`You can run ${limits.concurrent} generations at once. Wait for one to finish.`, 429);
    }
    if (usage.today >= limits.perDay) {
      throw new GenerationNotAllowedError(`You have reached the limit of ${limits.perDay} generations in 24 hours. Try again later.`, 429);
    }
    if (usage.month >= limits.perMonth) {
      throw new GenerationNotAllowedError(`You have reached the limit of ${limits.perMonth} generations in 30 days.`, 429);
    }
    const cost = creditsEnforced() ? values.costCredits ?? 0 : 0;
    await grantWelcomeCredits(tx, userId);
    if (cost > 0) {
      const balance = await balanceOf(tx, userId);
      if (balance < cost) {
        throw new GenerationNotAllowedError(`This needs ${cost} credits and you have ${balance}.`, 402);
      }
    }
    const [job] = await tx.insert(generationJobsTable).values({ ...values, userId })
      .onConflictDoNothing({ target: generationJobsTable.requestId }).returning();
    if (job && cost > 0) {
      await tx.insert(creditLedgerTable).values({
        userId, delta: -cost, kind: "charge", jobId: job.id, reference: `job:${job.id}:charge`, note: `${job.kind} generation`,
      });
    }
    return job;
  });
}

/**
 * Gives back every charge whose job failed, or was cancelled before the provider
 * started. Safe to repeat: the unique reference allows one refund per job. The
 * worker also runs it on every pass, so a crash cannot lose a refund.
 */
export async function refundUnusedCharges(executor: Executor = db, jobId?: number): Promise<void> {
  await executor.execute(sql`
    insert into credit_ledger (user_id, delta, kind, job_id, reference, note)
    select charge.user_id, -charge.delta, 'refund', charge.job_id, 'job:' || charge.job_id || ':refund',
      case when job.status = 'failed' then 'Generation failed' else 'Cancelled before it started' end
    from credit_ledger charge
    join generation_jobs job on job.id = charge.job_id
    where charge.kind = 'charge'
      and (job.status = 'failed' or (job.status = 'cancelled' and job.started_at is null))
      and not exists (select 1 from credit_ledger refund where refund.job_id = charge.job_id and refund.kind = 'refund')
      ${jobId === undefined ? sql`` : sql`and job.id = ${jobId}`}
    on conflict (reference) do nothing
  `);
}

export async function creditSummary(userId: string) {
  await grantWelcomeCredits(db, userId);
  const [balance, usage, entries] = await Promise.all([
    balanceOf(db, userId),
    usageOf(db, userId),
    db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId)).orderBy(desc(creditLedgerTable.id)).limit(20),
  ]);
  return {
    enabled: creditsEnforced(), balance, limits: generationLimits(), usage,
    entries: entries.map(({ id, delta, kind, note, createdAt }) => ({ id, delta, kind, note, createdAt })),
  };
}
