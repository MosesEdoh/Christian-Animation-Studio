import assert from "node:assert/strict";
import { test } from "node:test";
import { findModel, MODELS, normalizeGenerationParams, type ModelDefinition } from "../src/lib/generation/models";
import { GenerationProviderError, toGenerationProviderError, type ProviderAdapter } from "../src/lib/generation/adapters";
import { VideoGenerationProviderError } from "../src/lib/video-provider";

// Worker and route modules import the database package, which needs a URL but
// does not connect until a query runs. These tests never query.
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/unused";
const { runGenerationJob, retryDelayMs } = await import("../src/lib/generation/worker");
const { generationJobView, sameGenerationRequest } = await import("../src/routes/generationJobs");

const omni = findModel("google-omni-video")!;
const imageModel: ModelDefinition = {
  ...omni, id: "test-image", kind: "image", durationSeconds: undefined, maxReferenceImages: 0,
};

test("registry ids are unique and every video model has duration bounds", () => {
  assert.equal(new Set(MODELS.map(model => model.id)).size, MODELS.length);
  for (const model of MODELS) {
    if (model.kind === "video") assert.ok(model.durationSeconds, model.id);
  }
});

test("params get the model's defaults and a trimmed prompt", () => {
  const result = normalizeGenerationParams(omni, { prompt: "  A sunrise over hills  " });
  assert.deepEqual(result, {
    ok: true,
    params: { prompt: "A sunrise over hills", aspectRatio: "16:9", resolution: "720p", durationSeconds: 5, referenceImageUrls: [] },
  });
});

test("params outside the model's limits are refused", () => {
  assert.equal(normalizeGenerationParams(omni, { prompt: "   " }).ok, false);
  assert.equal(normalizeGenerationParams(omni, { prompt: "x".repeat(3_001) }).ok, false);
  assert.equal(normalizeGenerationParams(omni, { prompt: "ok", durationSeconds: 2 }).ok, false);
  assert.equal(normalizeGenerationParams(omni, { prompt: "ok", durationSeconds: 16 }).ok, false);
  assert.equal(normalizeGenerationParams(omni, { prompt: "ok", resolution: "4k" }).ok, false);
  assert.equal(normalizeGenerationParams(omni, { prompt: "ok", referenceImageUrls: ["/objects/a", "/objects/b"] }).ok, false);
  assert.equal(normalizeGenerationParams(imageModel, { prompt: "ok", durationSeconds: 5 }).ok, false);
  assert.equal(normalizeGenerationParams(imageModel, { prompt: "ok", referenceImageUrls: ["/objects/a"] }).ok, false);
});

test("duplicate reference images count once", () => {
  const result = normalizeGenerationParams(omni, { prompt: "ok", referenceImageUrls: ["/objects/a", "/objects/a"] });
  assert.ok(result.ok);
  assert.deepEqual(result.params.referenceImageUrls, ["/objects/a"]);
});

test("quota and outage errors are retryable; bad requests and missing setup are not", () => {
  assert.equal(toGenerationProviderError(new VideoGenerationProviderError("quota", 429, 20)).retryable, true);
  assert.equal(toGenerationProviderError(new VideoGenerationProviderError("quota", 429, 20)).retryAfterSeconds, 20);
  assert.equal(toGenerationProviderError(new VideoGenerationProviderError("down", 502)).retryable, true);
  assert.equal(toGenerationProviderError(new VideoGenerationProviderError("bad", 400)).retryable, false);
  assert.equal(toGenerationProviderError(new VideoGenerationProviderError("no key", 503)).retryable, false);
  assert.equal(toGenerationProviderError(new Error("socket")).retryable, true);
});

test("retry delay honors the provider's hint and grows with attempts", () => {
  assert.equal(retryDelayMs(1), 30_000);
  assert.equal(retryDelayMs(2), 60_000);
  assert.equal(retryDelayMs(1, 90), 90_000);
});

function fakeAdapter(overrides: Partial<ProviderAdapter> = {}) {
  const calls: unknown[] = [];
  const adapter: ProviderAdapter = {
    id: "google-omni",
    minIntervalMs: 15_000,
    async generate(request) {
      calls.push(request);
      return [{ bytes: Buffer.from("0000ftypisom"), contentType: "video/mp4", extension: "mp4" }];
    },
    ...overrides,
  };
  return { adapter, calls };
}

const job = (params: Record<string, unknown> = {}) => ({
  id: 7,
  model: "google-omni-video",
  provider: "google-omni",
  params: { prompt: "A lantern in the dark", aspectRatio: "16:9", resolution: "720p", durationSeconds: 5, referenceImageUrls: [], ...params },
});

test("a job runs through its adapter, loads references, and stores each output", async () => {
  const { adapter, calls } = fakeAdapter();
  const stored: string[] = [];
  const outputs = await runGenerationJob(job({ referenceImageUrls: ["/objects/ref"] }), new AbortController().signal, {
    adapters: { "google-omni": adapter },
    loadReference: async url => ({ data: Buffer.from(url).toString("base64"), mimeType: "image/png" }),
    persist: async (_bytes, extension, contentType) => { stored.push(`${extension}:${contentType}`); return "/objects/exports/out.mp4"; },
    lastCallAt: new Map(),
  });
  assert.deepEqual(outputs, [{ objectPath: "/objects/exports/out.mp4", contentType: "video/mp4" }]);
  assert.deepEqual(stored, ["mp4:video/mp4"]);
  assert.equal(calls.length, 1);
  assert.equal((calls[0] as { referenceImages: unknown[] }).referenceImages.length, 1);
});

test("calls to one provider are paced by its minimum interval", async () => {
  const { adapter } = fakeAdapter();
  let clock = 100_000;
  const waits: number[] = [];
  const dependencies = {
    adapters: { "google-omni": adapter } as const,
    persist: async () => "/objects/exports/out.mp4",
    wait: async (ms: number) => { waits.push(ms); clock += ms; },
    now: () => clock,
    lastCallAt: new Map(),
  };
  await runGenerationJob(job(), new AbortController().signal, dependencies);
  clock += 5_000;
  await runGenerationJob(job(), new AbortController().signal, dependencies);
  assert.deepEqual(waits, [10_000]);
});

test("a job whose provider no longer serves its model is refused, not re-routed", async () => {
  const { adapter, calls } = fakeAdapter();
  await assert.rejects(
    runGenerationJob({ ...job(), provider: "someone-else" }, new AbortController().signal, {
      adapters: { "google-omni": adapter }, lastCallAt: new Map(),
    }),
    /no longer available/,
  );
  await assert.rejects(
    runGenerationJob({ ...job(), model: "retired-model" }, new AbortController().signal, {
      adapters: { "google-omni": adapter }, lastCallAt: new Map(),
    }),
    /no longer available/,
  );
  assert.equal(calls.length, 0);
});

test("provider errors reach the worker unchanged", async () => {
  const { adapter } = fakeAdapter({
    async generate() { throw new GenerationProviderError("quota", true, 30); },
  });
  await assert.rejects(
    runGenerationJob(job(), new AbortController().signal, { adapters: { "google-omni": adapter }, lastCallAt: new Map() }),
    (error: unknown) => error instanceof GenerationProviderError && error.retryAfterSeconds === 30,
  );
});

test("repeated requests match regardless of stored key order", () => {
  const params = { prompt: "p", aspectRatio: "16:9" as const, resolution: "720p" as const, durationSeconds: 5, referenceImageUrls: [] };
  const stored = { model: "google-omni-video", params: { referenceImageUrls: [], durationSeconds: 5, resolution: "720p", aspectRatio: "16:9", prompt: "p" } };
  assert.equal(sameGenerationRequest(stored, "google-omni-video", params), true);
  assert.equal(sameGenerationRequest(stored, "google-omni-video", { ...params, durationSeconds: 6 }), false);
  assert.equal(sameGenerationRequest(stored, "other-model", params), false);
});

test("job view exposes outputs through protected storage URLs", () => {
  const view = generationJobView({
    id: 3, requestId: null, userId: "u", kind: "video", model: "google-omni-video", provider: "google-omni",
    status: "succeeded", params: { prompt: "p" }, outputs: [{ objectPath: "/objects/exports/a.mp4", contentType: "video/mp4" }],
    costCredits: 10, attempts: 1, error: null, availableAt: new Date(0), startedAt: new Date(0),
    completedAt: new Date(0), createdAt: new Date(0),
  });
  assert.deepEqual(view.outputs, [{ url: "/api/storage/objects/exports/a.mp4", contentType: "video/mp4" }]);
  assert.equal(view.prompt, "p");
  assert.equal("userId" in view, false);
});
