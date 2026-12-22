import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import {
  createBoundedDatabase,
  db,
  generationJobsTable,
  type GenerationJob,
  type GenerationJobOutput,
} from "@workspace/db";
import { logger } from "../logger";
import { ObjectStorageService } from "../objectStorage";
import { refundUnusedCharges } from "../credits";
import { recordObjectOwner } from "../projectAccess";
import { storePrivateMedia } from "../privateMedia";
import type { VideoReferenceImage } from "../video-provider";
import { ADAPTERS, toGenerationProviderError, type ProviderAdapter } from "./adapters";
import { findModel, type GenerationParams, type ProviderId } from "./models";
import { loadReferenceImage } from "./referenceImages";

export const GENERATION_LEASE_MS = 10 * 60_000;
export const GENERATION_JOB_BUDGET_MS = 9 * 60_000;
export const MAX_GENERATION_ATTEMPTS = 3;
const CANCELLATION_POLL_MS = 2_000;

export type RunJobDependencies = {
  adapters?: Readonly<Record<ProviderId, ProviderAdapter>>;
  loadReference?: (url: string) => Promise<VideoReferenceImage>;
  persist?: (bytes: Buffer, extension: string, contentType: string, signal: AbortSignal) => Promise<string>;
  wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  lastCallAt?: Map<ProviderId, number>;
};

async function persistBytes(bytes: Buffer, extension: string, contentType: string, signal: AbortSignal) {
  const directory = await mkdtemp(join(tmpdir(), "frame-faith-generation-"));
  try {
    const localPath = join(directory, `output.${extension}`);
    await writeFile(localPath, bytes, { flag: "wx" });
    return await storePrivateMedia(localPath, extension, contentType, signal);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function abortableWait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, milliseconds);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const processLastCallAt = new Map<ProviderId, number>();

/**
 * Runs one claimed job: routes it through the registry to its adapter, paces
 * the provider, and stores every output privately. No database access, so it
 * can be tested on its own.
 */
export async function runGenerationJob(
  job: Pick<GenerationJob, "id" | "model" | "provider" | "params">,
  signal: AbortSignal,
  dependencies: RunJobDependencies = {},
): Promise<GenerationJobOutput[]> {
  const model = findModel(job.model);
  // The provider recorded at submission wins; a registry change must not
  // silently move a queued job to a different provider.
  if (!model || model.provider !== job.provider) {
    throw new Error(`Model ${job.model} is no longer available from ${job.provider}.`);
  }
  const adapter = (dependencies.adapters ?? ADAPTERS)[model.provider];
  const params = job.params as GenerationParams;
  const loadReference = dependencies.loadReference ?? loadReferenceImage;
  const referenceImages: VideoReferenceImage[] = [];
  for (const url of params.referenceImageUrls ?? []) referenceImages.push(await loadReference(url));

  const now = dependencies.now ?? Date.now;
  const lastCallAt = dependencies.lastCallAt ?? processLastCallAt;
  const waitMs = (lastCallAt.get(adapter.id) ?? -Infinity) + adapter.minIntervalMs - now();
  if (waitMs > 0) await (dependencies.wait ?? abortableWait)(waitMs, signal);
  signal.throwIfAborted();
  lastCallAt.set(adapter.id, now());

  const generated = await adapter.generate({ model, params, referenceImages, signal });
  if (!generated.length) throw new Error("The provider returned no media.");
  const persist = dependencies.persist ?? persistBytes;
  const outputs: GenerationJobOutput[] = [];
  try {
    for (const item of generated) {
      outputs.push({
        objectPath: await persist(item.bytes, item.extension, item.contentType, signal),
        contentType: item.contentType,
      });
    }
  } catch (error) {
    await deleteOutputs(outputs);
    throw error;
  }
  return outputs;
}

async function deleteOutputs(outputs: GenerationJobOutput[]) {
  const storage = new ObjectStorageService();
  for (const output of outputs) {
    try {
      await (await storage.getObjectEntityFile(output.objectPath)).delete({ ignoreNotFound: true });
    } catch (error) {
      logger.warn({ err: error, objectPath: output.objectPath }, "Could not delete unused generation output");
    }
  }
}

/** Retry delay after a retryable failure: the provider's hint, else a growing backoff. */
export function retryDelayMs(attempts: number, retryAfterSeconds?: number): number {
  return Math.max((retryAfterSeconds ?? 0) * 1000, 30_000 * attempts);
}

// ---- Worker loop -----------------------------------------------------------

const workerDb = createBoundedDatabase();
const t = generationJobsTable;
let running = false;
let stopping = false;
let activeController: AbortController | null = null;
let activeRun: Promise<unknown> | null = null;
let activeJob: GenerationJob | null = null;

const stillRunning = (job: GenerationJob) =>
  and(eq(t.id, job.id), eq(t.status, "running"), eq(t.startedAt, job.startedAt!));

async function recoverExpiredLeases() {
  const expired = and(eq(t.status, "running"), lt(t.startedAt, new Date(Date.now() - GENERATION_LEASE_MS)));
  await workerDb.update(t).set({ status: "failed", error: "Generation stopped responding too many times.", completedAt: new Date() })
    .where(and(expired, sql`${t.attempts} >= ${MAX_GENERATION_ATTEMPTS}`));
  await workerDb.update(t).set({ status: "queued", startedAt: null })
    .where(and(expired, sql`${t.attempts} < ${MAX_GENERATION_ATTEMPTS}`));
  await refundUnusedCharges(workerDb);
}

async function claimNextJob(): Promise<GenerationJob | undefined> {
  // SKIP LOCKED lets several API instances claim different jobs without waiting on each other.
  const [job] = await workerDb.update(t)
    .set({ status: "running", startedAt: new Date(), attempts: sql`${t.attempts} + 1`, error: null })
    .where(and(eq(t.status, "queued"), eq(t.id, sql`(
      SELECT id FROM generation_jobs
      WHERE status = 'queued' AND available_at <= now()
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
    )`)))
    .returning();
  return job;
}

async function processJob(job: GenerationJob) {
  const controller = new AbortController();
  activeController = controller;
  activeJob = job;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(GENERATION_JOB_BUDGET_MS)]);
  let checking = false;
  const poll = setInterval(async () => {
    if (checking || controller.signal.aborted) return;
    checking = true;
    try {
      const [current] = await workerDb.select({ status: t.status }).from(t).where(eq(t.id, job.id));
      if (current?.status !== "running") controller.abort(new Error("Generation cancelled"));
    } catch (error) {
      logger.warn({ err: error, jobId: job.id }, "Could not check generation cancellation");
    } finally { checking = false; }
  }, CANCELLATION_POLL_MS);

  try {
    const run = runGenerationJob(job, signal);
    activeRun = run;
    const outputs = await run;
    // Files open only for their owner, so record it before the job shows as done.
    if (job.userId) for (const output of outputs) await recordObjectOwner(output.objectPath, job.userId);
    const [saved] = await workerDb.update(t)
      .set({ status: "succeeded", outputs, completedAt: new Date(), error: null })
      .where(stillRunning(job)).returning({ id: t.id });
    // Cancelled while the provider was working: the media is not wanted.
    if (!saved) await deleteOutputs(outputs);
  } catch (error) {
    if (stopping) return; // stopGenerationWorker re-queues the job.
    if (controller.signal.aborted) return; // Cancelled; the row already says so.
    const failure = toGenerationProviderError(error);
    const retry = failure.retryable && job.attempts < MAX_GENERATION_ATTEMPTS;
    logger.warn({ err: error, jobId: job.id, model: job.model, attempt: job.attempts, retry }, "Generation job failed");
    await workerDb.update(t).set(retry
      ? { status: "queued", startedAt: null, error: failure.message,
          availableAt: new Date(Date.now() + retryDelayMs(job.attempts, failure.retryAfterSeconds)) }
      : { status: "failed", error: failure.message, completedAt: new Date() })
      .where(stillRunning(job));
    if (!retry) await refundUnusedCharges(workerDb, job.id);
  } finally {
    clearInterval(poll);
    activeController = null;
    activeRun = null;
    activeJob = null;
  }
}

export async function wakeGenerationWorker() {
  if (running || stopping) return;
  running = true;
  try {
    await recoverExpiredLeases();
    while (!stopping) {
      const job = await claimNextJob();
      if (!job) break;
      await processJob(job);
    }
  } catch (error) {
    logger.error({ err: error }, "Generation worker failed");
  } finally {
    running = false;
  }
}

/** On shutdown, hand the active job back to the queue without counting the attempt. */
export async function stopGenerationWorker() {
  stopping = true;
  const job = activeJob;
  activeController?.abort(new Error("Studio server is restarting"));
  await activeRun?.catch(() => {});
  if (job) {
    await workerDb.update(t)
      .set({ status: "queued", startedAt: null, attempts: sql`greatest(${t.attempts} - 1, 0)` })
      .where(stillRunning(job));
  }
}

export async function cancelGenerationJob(id: number, userId: string) {
  const [cancelled] = await db.update(t)
    .set({ status: "cancelled", completedAt: new Date() })
    .where(and(eq(t.id, id), eq(t.userId, userId), inArray(t.status, ["queued", "running"]))).returning();
  if (cancelled && activeJob?.id === id) activeController?.abort(new Error("Generation cancelled"));
  if (cancelled) {
    await refundUnusedCharges(db, id);
    return cancelled;
  }
  const [existing] = await db.select().from(t).where(and(eq(t.id, id), eq(t.userId, userId)));
  return existing;
}
