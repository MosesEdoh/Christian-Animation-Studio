/**
 * Proves that two creators can never see or change each other's studio work.
 *
 * Runs against a real, disposable PostgreSQL database (never the studio's own):
 *   TENANCY_DATABASE_URL=postgresql://…/frame_faith_test  (name must end in _test)
 * Create it once and push the schema with `pnpm test:tenancy` from the repo root.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import express from "express";
import { clerkSession } from "./helpers/clerkSession";
import { hashTrustedDeviceToken } from "../src/lib/trustedDevice";

const testDatabaseUrl = process.env.TENANCY_DATABASE_URL;
const safeDatabase = !!testDatabaseUrl && /_test(\?|$)/.test(new URL(testDatabaseUrl).pathname + "");
const storageDir = await mkdtemp(join(tmpdir(), "ff-tenancy-storage-"));
if (safeDatabase) {
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.LOCAL_OBJECT_STORAGE_DIR = storageDir;
  process.env.LEGACY_PROJECT_OWNER_ID = "creator-legacy";
  delete process.env.REPL_ID;
}

const tokens = { "creator-a": "a".repeat(43), "creator-b": "b".repeat(43), "creator-legacy": "l".repeat(43) } as const;
type Creator = keyof typeof tokens;

describe("each creator has a private studio", { skip: safeDatabase ? false : "set TENANCY_DATABASE_URL to a *_test database" }, () => {
  let schema: typeof import("@workspace/db");
  let app: express.Express;
  let server: import("node:http").Server;
  let baseUrl = "";

  async function call(creator: Creator | null, method: string, path: string, body?: unknown, device: Creator | null = creator) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (device) headers["x-studio-device"] = tokens[device];
    if (creator) headers["x-test-creator"] = creator;
    const response = await fetch(`${baseUrl}/api${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: response.status, json };
  }

  before(async () => {
    schema = await import("@workspace/db");
    const { db, pool } = schema as typeof schema & { pool?: { query(sql: string): Promise<unknown> } };
    const { sql } = await import("drizzle-orm");
    await db.execute(sql`truncate table credit_ledger, generation_jobs, studio_object_owners, studio_assets, studio_clips, studio_shots, studio_scenes,
      studio_characters, studio_episodes, studio_exports, studio_projects, studio_trusted_devices, users restart identity cascade`);
    void pool;
    for (const [creator, token] of Object.entries(tokens)) {
      await db.insert(schema.studioTrustedDevicesTable).values({
        tokenHash: hashTrustedDeviceToken(token), createdByUserId: creator, label: `${creator} browser`,
      });
    }
    const { default: routes } = await import("../src/routes/index");
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const creator = req.get("x-test-creator");
      Object.assign(req, clerkSession(creator ? { userId: creator } : null, `clerk_${creator ?? "none"}`));
      req.log = { error() {}, warn() {}, info() {} } as typeof req.log;
      next();
    });
    app.use("/api", routes);
    app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    server?.close();
    await rm(storageDir, { recursive: true, force: true });
    const { pool } = schema as unknown as { pool?: { end(): Promise<void> } };
    await pool?.end?.();
  });

  test("new creators each get their own starter project", async () => {
    const a = await call("creator-a", "GET", "/studio/bootstrap");
    const b = await call("creator-b", "GET", "/studio/bootstrap");
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.notEqual(a.json.project.id, b.json.project.id);
    assert.equal(a.json.project.title, "The Lightbearer");
    const aEpisodes = new Set(a.json.episodes.map((episode: { id: number }) => episode.id));
    assert.ok(b.json.episodes.every((episode: { id: number }) => !aEpisodes.has(episode.id)));
    const aShots = new Set(a.json.shots.map((shot: { id: number }) => shot.id));
    assert.ok(b.json.shots.every((shot: { id: number }) => !aShots.has(shot.id)));
    // Opening the studio twice must not create a second starter project.
    await Promise.all([call("creator-a", "GET", "/studio/bootstrap"), call("creator-a", "GET", "/studio/bootstrap")]);
    assert.equal((await call("creator-a", "GET", "/studio/projects")).json.length, 1);
  });

  test("a creator cannot read, list or switch to another creator's project", async () => {
    const a = (await call("creator-a", "GET", "/studio/bootstrap")).json;
    const bProjects = await call("creator-b", "GET", "/studio/projects");
    assert.ok(bProjects.json.every((project: { id: number }) => project.id !== a.project.id));
    assert.equal((await call("creator-b", "POST", `/studio/projects/${a.project.id}/activate`)).status, 404);
    const bAfter = (await call("creator-b", "GET", "/studio/bootstrap")).json;
    assert.notEqual(bAfter.project.id, a.project.id);
  });

  test("a creator cannot change another creator's story, shots or characters", async () => {
    const a = (await call("creator-a", "GET", "/studio/bootstrap")).json;
    const scene = a.scenes[0];
    const shot = a.shots[0];
    const character = a.characters[0];
    const episode = a.episodes[0];
    const attempts = [
      await call("creator-b", "PATCH", `/studio/scenes/${scene.id}`, { content: "overwritten" }),
      await call("creator-b", "PATCH", `/studio/shots/${shot.id}`, { description: "overwritten" }),
      await call("creator-b", "PATCH", `/studio/characters/${character.id}`, { name: "overwritten" }),
      await call("creator-b", "POST", "/studio/scenes", { episodeId: episode.id, heading: "X", synopsis: "X", content: "X" }),
      await call("creator-b", "POST", "/studio/shots", { sceneId: scene.id, description: "X", shotType: "Wide", movement: "Static", angle: "Eye", beat: "X", duration: "00:04" }),
      await call("creator-b", "PATCH", "/studio/shots/reorder", { sceneId: scene.id, shotIds: a.shots.filter((s: { sceneId: number }) => s.sceneId === scene.id).map((s: { id: number }) => s.id) }),
      await call("creator-b", "PATCH", "/studio/project", { activeEpisodeId: episode.id }),
      await call("creator-b", "POST", `/studio/episodes/${episode.id}/complete`, { ageBand: "9-12" }),
      await call("creator-b", "GET", `/studio/episodes/${episode.id}/video`),
      await call("creator-b", "POST", "/studio/generation/shots", { shotId: shot.id, prompt: "test" }),
    ];
    for (const attempt of attempts) assert.equal(attempt.status, 404, JSON.stringify(attempt.json));
    const unchanged = (await call("creator-a", "GET", "/studio/bootstrap")).json;
    assert.equal(unchanged.scenes[0].content, scene.content);
    assert.equal(unchanged.shots[0].description, shot.description);
    assert.equal(unchanged.characters[0].name, character.name);
    assert.equal(unchanged.scenes.length, a.scenes.length);
    assert.equal(unchanged.shots.length, a.shots.length);
  });

  test("the owner can still edit their own work", async () => {
    const a = (await call("creator-a", "GET", "/studio/bootstrap")).json;
    const edited = await call("creator-a", "PATCH", `/studio/scenes/${a.scenes[0].id}`, { synopsis: "Owner edit" });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.synopsis, "Owner edit");
  });

  test("private files are readable only by the creator who uploaded them", async () => {
    const upload = await call("creator-a", "POST", "/storage/uploads/request-url", { name: "ref.png", size: 4, contentType: "image/png" });
    assert.equal(upload.status, 200);
    const objectPath: string = upload.json.objectPath;
    const { objectStorageClient } = await import("../src/lib/objectStorage");
    await (objectStorageClient.bucket("local-bucket").file(`private/${objectPath.slice("/objects/".length)}`) as unknown as {
      save(data: Buffer, options: { contentType: string }): Promise<void>;
    }).save(Buffer.from([137, 80, 78, 71]), { contentType: "image/png" });

    assert.equal((await call("creator-a", "GET", `/storage${objectPath}`)).status, 200);
    assert.equal((await call("creator-b", "GET", `/storage${objectPath}`)).status, 404);
    // B cannot claim A's upload as their own reference image or character picture.
    const asset = await call("creator-b", "POST", "/studio/assets", {
      kind: "storyboard", objectPath, name: "stolen.png", contentType: "image/png",
    });
    assert.equal(asset.status, 404);
    const b = (await call("creator-b", "GET", "/studio/bootstrap")).json;
    const steal = await call("creator-b", "PATCH", `/studio/characters/${b.characters[0].id}`, { referenceImageUrl: objectPath });
    assert.equal(steal.status, 404);
    // A unknown, never-issued path is not readable either.
    assert.equal((await call("creator-a", "GET", `/storage/objects/uploads/${randomUUID()}`)).status, 404);
  });

  test("a browser trusted by one creator does not open another creator's studio", async () => {
    const borrowed = await call("creator-b", "GET", "/studio/bootstrap", undefined, "creator-a");
    assert.equal(borrowed.status, 403);
    const status = await call("creator-b", "GET", "/studio/trusted-device/status", undefined, "creator-a");
    assert.equal(status.status, 200);
    assert.equal(status.json.trusted, false);
    const signedOut = await call(null, "GET", "/studio/bootstrap", undefined, "creator-a");
    assert.equal(signedOut.status, 401);
  });

  test("movies are listed, played and removed only inside their own project", async () => {
    const a = (await call("creator-a", "GET", "/studio/bootstrap")).json;
    const [movie] = await schema.db.insert(schema.studioExportsTable).values({
      projectId: a.project.id, episodeId: a.episodes[0].id, aspectRatio: "16:9", quality: "720p",
      status: "ready", progress: 100, objectPath: `/objects/exports/${randomUUID()}.mp4`, sizeBytes: 10,
    }).returning();
    assert.equal((await call("creator-a", "GET", "/studio/exports")).json.length, 1);
    assert.equal((await call("creator-b", "GET", "/studio/exports")).json.length, 0);
    assert.equal((await call("creator-b", "GET", "/studio/exports/storage")).json.savedMovieCount, 0);
    assert.equal((await call("creator-b", "GET", `/studio/exports/${movie!.id}/file`)).status, 404);
    assert.equal((await call("creator-b", "POST", `/studio/exports/${movie!.id}/cancel`)).status, 404);
    assert.equal((await call("creator-b", "DELETE", `/studio/exports/${movie!.id}`)).status, 204);
    assert.equal((await call("creator-a", "GET", "/studio/exports")).json.length, 1, "B's delete must not remove A's movie");
    const preflight = await call("creator-b", "GET", `/studio/exports/preflight?episodeId=${a.episodes[0].id}&aspectRatio=16:9`);
    assert.equal(preflight.status, 404);
  });

  test("creating and switching projects stays within the creator's own projects", async () => {
    const created = await call("creator-b", "POST", "/studio/projects", { title: "B's second series", template: "blank" });
    assert.equal(created.status, 201);
    const bootstrap = (await call("creator-b", "GET", "/studio/bootstrap")).json;
    assert.equal(bootstrap.project.id, created.json.id);
    assert.equal(bootstrap.episodes.length, 1);
    assert.equal(bootstrap.characters.length, 0);
    const listed = (await call("creator-b", "GET", "/studio/projects")).json;
    assert.equal(listed.length, 2);
    assert.equal((await call("creator-a", "POST", `/studio/projects/${created.json.id}/activate`)).status, 404);
    assert.equal((await call("creator-b", "POST", "/studio/projects", { title: "" })).status, 400);
  });

  test("projects from before accounts go only to the configured legacy owner", async () => {
    const [legacy] = await schema.db.insert(schema.studioProjectsTable).values({
      title: "Old shared studio", logline: "", audience: "", seasonLabel: "", activeEpisodeId: 0,
    }).returning();
    const b = await call("creator-b", "GET", "/studio/projects");
    assert.ok(b.json.every((project: { id: number }) => project.id !== legacy!.id));
    const owner = await call("creator-legacy", "GET", "/studio/projects");
    assert.ok(owner.json.some((project: { id: number }) => project.id === legacy!.id));
  });
});
