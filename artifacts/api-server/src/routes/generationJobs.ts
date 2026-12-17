import { Router } from "express";
import { desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import {
  db,
  generationJobsTable,
  studioAssetsTable,
  studioCharactersTable,
  studioShotsTable,
  type GenerationJob,
} from "@workspace/db";
import {
  CancelGenerationJobParams,
  CancelGenerationJobResponse,
  CreateGenerationJobBody,
  CreateGenerationJobResponse,
  GetGenerationJobParams,
  GetGenerationJobResponse,
  ListGenerationJobsQueryParams,
  ListGenerationJobsResponse,
  ListGenerationModelsResponse,
} from "@workspace/api-zod";
import { MODELS, findModel, normalizeGenerationParams, type GenerationParams } from "../lib/generation/models";
import { referenceObjectPath } from "../lib/generation/referenceImages";
import { cancelGenerationJob, wakeGenerationWorker } from "../lib/generation/worker";

const MAX_PENDING_JOBS = 32;
const router = Router();

export function generationJobView(job: GenerationJob) {
  const params = job.params as Partial<GenerationParams>;
  return {
    id: job.id,
    requestId: job.requestId,
    kind: job.kind,
    model: job.model,
    provider: job.provider,
    status: job.status,
    prompt: params.prompt ?? "",
    outputs: job.outputs.map(output => ({
      url: `/api/storage${output.objectPath}`,
      contentType: output.contentType,
    })),
    costCredits: job.costCredits,
    attempts: job.attempts,
    error: job.error,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

/** Postgres jsonb does not keep key order, so compare stored params field by field. */
export function sameGenerationRequest(
  existing: Pick<GenerationJob, "model" | "params">,
  model: string,
  params: GenerationParams,
): boolean {
  const stored = existing.params as Partial<GenerationParams>;
  return existing.model === model
    && stored.prompt === params.prompt
    && stored.aspectRatio === params.aspectRatio
    && stored.resolution === params.resolution
    && stored.durationSeconds === params.durationSeconds
    && JSON.stringify(stored.referenceImageUrls ?? []) === JSON.stringify(params.referenceImageUrls);
}

/** Only images already saved in the studio may be sent to a provider. */
async function unknownReferences(urls: string[]): Promise<string[]> {
  const unknown: string[] = [];
  for (const url of urls) {
    const objectPath = referenceObjectPath(url);
    if (!objectPath) { unknown.push(url); continue; }
    const forms = [objectPath, `/api/storage${objectPath}`];
    const [asset] = await db.select({ id: studioAssetsTable.id }).from(studioAssetsTable)
      .where(inArray(studioAssetsTable.objectPath, forms)).limit(1);
    if (asset) continue;
    const [shot] = await db.select({ id: studioShotsTable.id }).from(studioShotsTable)
      .where(inArray(studioShotsTable.referenceImageUrl, forms)).limit(1);
    if (shot) continue;
    const [character] = await db.select({ id: studioCharactersTable.id }).from(studioCharactersTable)
      .where(inArray(studioCharactersTable.referenceImageUrl, forms)).limit(1);
    if (!character) unknown.push(url);
  }
  return unknown;
}

router.get("/studio/generation/models", (_req, res): void => {
  res.json(ListGenerationModelsResponse.parse(MODELS.map(model => ({
    id: model.id,
    label: model.label,
    kind: model.kind,
    provider: model.provider,
    costCredits: model.costCredits,
    aspectRatios: model.aspectRatios,
    resolutions: model.resolutions,
    durationSeconds: model.durationSeconds ?? null,
    maxReferenceImages: model.maxReferenceImages,
    maxPromptLength: model.maxPromptLength,
  }))));
});

router.get("/studio/generation/jobs", async (req, res): Promise<void> => {
  const parsed = ListGenerationJobsQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Choose a valid job cursor and page size (1–100)." }); return; }
  const rows = await db.select().from(generationJobsTable)
    .where(parsed.data.beforeId === undefined ? undefined : lt(generationJobsTable.id, parsed.data.beforeId))
    .orderBy(desc(generationJobsTable.id)).limit(parsed.data.limit ?? 50);
  res.json(ListGenerationJobsResponse.parse(rows.map(generationJobView)));
});

router.post("/studio/generation/jobs", async (req, res): Promise<void> => {
  const parsed = CreateGenerationJobBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Choose a model and enter a prompt." }); return; }
  const { requestId, referenceSafetyConfirmed, model: modelId, ...input } = parsed.data;
  const model = findModel(modelId);
  if (!model) { res.status(400).json({ error: "Choose one of the available models." }); return; }
  const normalized = normalizeGenerationParams(model, input);
  if (!normalized.ok) { res.status(400).json({ error: normalized.error }); return; }
  const params = normalized.params;

  // Look up a repeated request before other checks, so a lost response stays
  // recoverable even after the job finishes or the queue fills.
  async function replayRequest(): Promise<boolean> {
    if (!requestId) return false;
    const [existing] = await db.select().from(generationJobsTable).where(eq(generationJobsTable.requestId, requestId));
    if (!existing) return false;
    if (!sameGenerationRequest(existing, model!.id, params)) {
      res.status(409).json({ error: "This request ID was already used for a different job. Use a new request ID." });
    } else {
      res.status(202).json(CreateGenerationJobResponse.parse(generationJobView(existing)));
    }
    return true;
  }
  if (await replayRequest()) return;

  if (params.referenceImageUrls.length) {
    if (!referenceSafetyConfirmed) {
      res.status(400).json({
        error: "Confirm the reference images are authorized for AI processing and do not depict a child or minor.",
      });
      return;
    }
    if ((await unknownReferences(params.referenceImageUrls)).length) {
      res.status(400).json({ error: "Use reference images saved in the studio." });
      return;
    }
  }

  const [{ pending }] = await db.select({ pending: sql`count(*)`.mapWith(Number) }).from(generationJobsTable)
    .where(or(eq(generationJobsTable.status, "queued"), eq(generationJobsTable.status, "running")));
  if (pending! >= MAX_PENDING_JOBS) {
    res.status(429).json({ error: "The generation queue is full. Wait for current jobs to finish." });
    return;
  }

  // The unique request ID arbitrates concurrent submissions across API instances.
  const [job] = await db.insert(generationJobsTable).values({
    requestId: requestId ?? null,
    userId: req.dbUser?.id ?? null,
    kind: model.kind,
    model: model.id,
    provider: model.provider,
    params,
    costCredits: model.costCredits,
  }).onConflictDoNothing({ target: generationJobsTable.requestId }).returning();
  if (!job) {
    if (await replayRequest()) return;
    res.status(503).json({ error: "Could not recover the generation request. Retry with the same request ID." });
    return;
  }
  res.status(202).json(CreateGenerationJobResponse.parse(generationJobView(job)));
  void wakeGenerationWorker();
});

router.get("/studio/generation/jobs/:id", async (req, res): Promise<void> => {
  const parsed = GetGenerationJobParams.safeParse(req.params);
  if (!parsed.success) { res.status(404).json({ error: "Job not found" }); return; }
  const [job] = await db.select().from(generationJobsTable).where(eq(generationJobsTable.id, parsed.data.id));
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  res.json(GetGenerationJobResponse.parse(generationJobView(job)));
});

router.post("/studio/generation/jobs/:id/cancel", async (req, res): Promise<void> => {
  const parsed = CancelGenerationJobParams.safeParse(req.params);
  if (!parsed.success) { res.status(404).json({ error: "Job not found" }); return; }
  const job = await cancelGenerationJob(parsed.data.id);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  res.json(CancelGenerationJobResponse.parse(generationJobView(job)));
});

export default router;
