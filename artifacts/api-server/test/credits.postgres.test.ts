/** Credits and per-creator generation limits, against a disposable *_test database. */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import express from "express";
import { clerkSession } from "./helpers/clerkSession";
import { hashTrustedDeviceToken } from "../src/lib/trustedDevice";

const url = process.env.TENANCY_DATABASE_URL;
const safe = !!url && new URL(url).pathname.endsWith("_test");
if (safe) process.env.DATABASE_URL = url;

describe("credits and generation limits", { skip: safe ? false : "set TENANCY_DATABASE_URL to a *_test database" }, () => {
  let d: typeof import("@workspace/db");
  let credits: typeof import("../src/lib/credits");
  let worker: typeof import("../src/lib/generation/worker");
  let sql: typeof import("drizzle-orm").sql;
  let server: import("node:http").Server;
  let base = "";
  const cost = 10;
  const accept = (userId: string, extra: Record<string, unknown> = {}) => credits.acceptGenerationJob(userId, {
    kind: "video", model: "google-omni-video", provider: "google-omni", params: { prompt: "p" }, costCredits: cost, ...extra,
  });
  const grant = (userId: string, delta: number) => d.db.insert(d.creditLedgerTable)
    .values({ userId, delta, kind: "grant", reference: randomUUID() });
  const balance = async (userId: string) => (await credits.creditSummary(userId)).balance;
  const setStatus = (id: number, values: Record<string, unknown>) =>
    d.db.update(d.generationJobsTable).set(values).where(sql`id = ${id}`);
  const call = async (user: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}/api/studio${path}`, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { "content-type": "application/json", "x-studio-device": user.repeat(43), "x-test-creator": user },
    });
    return { status: response.status, json: await response.json() as any };
  };

  before(async () => {
    d = await import("@workspace/db");
    ({ sql } = await import("drizzle-orm"));
    credits = await import("../src/lib/credits");
    worker = await import("../src/lib/generation/worker");
    await worker.stopGenerationWorker(); // Jobs must stay queued: never call a real provider here.
    const { default: routes } = await import("../src/routes/index");
    const app = express();
    app.use(express.json(), (req, _res, next) => {
      const user = req.get("x-test-creator")!;
      Object.assign(req, clerkSession({ userId: user }, `clerk_${user}`));
      req.log = { error() {}, warn() {}, info() {} } as never;
      next();
    }, );
    app.use("/api", routes);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  beforeEach(async () => {
    await d.db.execute(sql`truncate table credit_ledger, generation_jobs, studio_trusted_devices restart identity`);
    for (const user of ["a", "b"]) await d.db.insert(d.studioTrustedDevicesTable)
      .values({ tokenHash: hashTrustedDeviceToken(user.repeat(43)), createdByUserId: user, label: user });
    process.env.CREDITS_ENFORCED = "1";
    for (const name of ["SIGNUP_CREDITS", "GENERATION_MAX_ACTIVE", "GENERATION_MAX_PER_DAY", "GENERATION_MAX_PER_MONTH"]) delete process.env[name];
  });
  after(async () => { server?.close(); await d.pool.end(); });

  test("a job is charged once and refused without enough credits", async () => {
    await assert.rejects(accept("a"), { statusCode: 402 });
    assert.equal((await d.db.select().from(d.generationJobsTable)).length, 0);
    await grant("a", 15);
    assert.ok(await accept("a"));
    assert.equal(await balance("a"), 5);
    await assert.rejects(accept("a"), { statusCode: 402 });
    assert.equal(await balance("a"), 5);
  });

  test("simultaneous requests cannot overspend", async () => {
    process.env.GENERATION_MAX_ACTIVE = "50";
    await grant("a", 30);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => accept("a")));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 3);
    assert.equal(await balance("a"), 0);
  });

  test("a repeated request ID is never charged twice", async () => {
    await grant("a", 50);
    const results = await Promise.all([1, 2, 3].map(() => accept("a", { requestId: "same" })));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await balance("a"), 40);
  });

  test("failed jobs are refunded exactly once, successful ones are not", async () => {
    await grant("a", 30);
    const failed = (await accept("a"))!, done = (await accept("a"))!;
    await setStatus(failed.id, { status: "failed", startedAt: new Date() });
    await setStatus(done.id, { status: "succeeded", startedAt: new Date() });
    await Promise.all([1, 2, 3].map(() => credits.refundUnusedCharges()));
    await credits.refundUnusedCharges(d.db, failed.id);
    assert.equal(await balance("a"), 20);
  });

  test("cancelling refunds a waiting job but not one the provider already started", async () => {
    await grant("a", 30);
    const waiting = (await accept("a"))!, started = (await accept("a"))!;
    await setStatus(started.id, { status: "running", startedAt: new Date() });
    await worker.cancelGenerationJob(waiting.id, "a");
    await worker.cancelGenerationJob(started.id, "a");
    assert.equal(await balance("a"), 20);
  });

  test("limits apply per creator, even when credits are off", async () => {
    process.env.CREDITS_ENFORCED = "0";
    process.env.GENERATION_MAX_ACTIVE = "2";
    process.env.GENERATION_MAX_PER_DAY = "3";
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => accept("a")));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 2);
    assert.ok(await accept("b"));
    await d.db.execute(sql`update generation_jobs set status = 'succeeded'`);
    assert.ok(await accept("a"));
    await d.db.execute(sql`update generation_jobs set status = 'succeeded'`);
    await assert.rejects(accept("a"), { statusCode: 429 });
    assert.equal(await balance("a"), 0);
  });

  test("welcome credits are given once", async () => {
    process.env.SIGNUP_CREDITS = "25";
    await Promise.all([balance("a"), balance("a"), accept("a")]);
    assert.equal(await balance("a"), 15);
  });

  test("a creator cannot see, open, cancel or replay another creator's job", async () => {
    await grant("a", 50); await grant("b", 50);
    const body = { requestId: "req-1", model: "google-omni-video", prompt: "A lantern" };
    const mine = await call("a", "POST", "/generation/jobs", body);
    assert.equal(mine.status, 202);
    assert.equal((await call("a", "POST", "/generation/jobs", body)).json.id, mine.json.id);
    assert.deepEqual((await call("b", "GET", "/generation/jobs")).json, []);
    assert.equal((await call("b", "GET", `/generation/jobs/${mine.json.id}`)).status, 404);
    assert.equal((await call("b", "POST", `/generation/jobs/${mine.json.id}/cancel`)).status, 404);
    assert.equal((await call("b", "POST", "/generation/jobs", body)).status, 409);
    assert.equal((await call("a", "GET", `/generation/jobs/${mine.json.id}`)).json.status, "queued");
    assert.equal((await call("a", "GET", "/credits")).json.balance, 40);
    assert.equal((await call("b", "GET", "/credits")).json.balance, 50);
  });

  test("a shot clip that fails is recorded and refunded", async () => {
    delete process.env.GEMINI_API_KEY;
    process.env.VIDEO_PROVIDER = "not-configured";
    await grant("a", 10);
    const shot = (await call("a", "GET", "/bootstrap")).json.shots[0];
    assert.equal((await call("a", "POST", "/generation/shots", { shotId: shot.id, prompt: "p" })).status, 503);
    const [job] = await d.db.select().from(d.generationJobsTable);
    assert.equal(job.status, "failed");
    assert.equal(await balance("a"), 10);
  });
});
