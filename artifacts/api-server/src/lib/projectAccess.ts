/**
 * PROJECT ACCESS — every studio request works inside one project that the
 * signed-in creator owns. Nothing in the studio may read or change another
 * creator's projects, episodes, scenes, shots, characters, clips or files.
 *
 * Routes call `activeProjectFor(user)` and then the `owned*` helpers, which
 * return null (→ 404) for anything outside that project.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  studioAssetsTable,
  studioCharactersTable,
  studioClipsTable,
  studioEpisodesTable,
  studioExportsTable,
  studioObjectOwnersTable,
  studioProjectsTable,
  studioScenesTable,
  studioShotsTable,
  usersTable,
  type StudioProject,
  type User,
} from "@workspace/db";
import { insertBlankProject, insertStarterProject, type ProjectDetails } from "./projectTemplates";

export type StudioTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** How many projects one creator may own (keeps storage and abuse bounded). */
export const MAX_PROJECTS_PER_USER = 20;

export class ProjectLimitError extends Error {
  constructor() {
    super(`You can have up to ${MAX_PROJECTS_PER_USER} projects. Delete or reuse one to start another.`);
    this.name = "ProjectLimitError";
  }
}

// Serialize project bookkeeping per creator (two tabs opening the studio at the
// same moment must not create two starter projects).
async function lockCreator(tx: StudioTx, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`studio-owner:${userId}`}))`);
}

// ---- Projects made before accounts existed ---------------------------------

const claimedLegacyOwners = new Set<string>();

/**
 * Projects created before multi-user support have no owner and are invisible to
 * everyone. If LEGACY_PROJECT_OWNER_ID names this creator, they take ownership of
 * those projects (and their saved files) the first time they open the studio.
 */
export async function claimLegacyProjects(userId: string): Promise<void> {
  const legacyOwner = process.env.LEGACY_PROJECT_OWNER_ID?.trim();
  if (!legacyOwner || legacyOwner !== userId || claimedLegacyOwners.has(userId)) return;
  await db.transaction(async tx => {
    await lockCreator(tx, userId);
    const claimed = await tx.update(studioProjectsTable)
      .set({ ownerUserId: userId })
      .where(isNull(studioProjectsTable.ownerUserId))
      .returning({ id: studioProjectsTable.id });
    const owned = await tx.select({ id: studioProjectsTable.id }).from(studioProjectsTable)
      .where(eq(studioProjectsTable.ownerUserId, userId)).orderBy(asc(studioProjectsTable.id));
    const ownedIds = owned.map(project => project.id);
    if (ownedIds.length > 0) {
      // Movie exports used to have no project: attach them through their episode,
      // or (series exports) to the oldest claimed project.
      await tx.execute(sql`
        update ${studioExportsTable} e set project_id = ep.project_id
        from ${studioEpisodesTable} ep
        where e.project_id is null and e.episode_id = ep.id and ep.project_id in ${ownedIds}`);
      await tx.update(studioExportsTable).set({ projectId: ownedIds[0]! })
        .where(and(isNull(studioExportsTable.projectId), isNull(studioExportsTable.episodeId)));
      await recordProjectFilesForOwner(tx, ownedIds, userId);
    }
    if (claimed.length > 0) console.info(`Claimed ${claimed.length} legacy studio project(s) for the configured owner.`);
  });
  claimedLegacyOwners.add(userId);
}

async function recordProjectFilesForOwner(tx: StudioTx, projectIds: number[], userId: string) {
  const paths = new Set<string>();
  const add = (value: string | null | undefined) => {
    const path = normalizeObjectPath(value);
    if (path) paths.add(path);
  };
  const assets = await tx.select({ path: studioAssetsTable.objectPath }).from(studioAssetsTable)
    .where(inArray(studioAssetsTable.projectId, projectIds));
  assets.forEach(row => add(row.path));
  const characters = await tx.select({ path: studioCharactersTable.referenceImageUrl }).from(studioCharactersTable)
    .where(inArray(studioCharactersTable.projectId, projectIds));
  characters.forEach(row => add(row.path));
  const exports = await tx.select({ path: studioExportsTable.objectPath }).from(studioExportsTable)
    .where(inArray(studioExportsTable.projectId, projectIds));
  exports.forEach(row => add(row.path));
  const shotRows = await tx.select({ ref: studioShotsTable.referenceImageUrl, clip: studioClipsTable.url })
    .from(studioShotsTable)
    .innerJoin(studioScenesTable, eq(studioShotsTable.sceneId, studioScenesTable.id))
    .innerJoin(studioEpisodesTable, eq(studioScenesTable.episodeId, studioEpisodesTable.id))
    .leftJoin(studioClipsTable, eq(studioClipsTable.shotId, studioShotsTable.id))
    .where(inArray(studioEpisodesTable.projectId, projectIds));
  shotRows.forEach(row => { add(row.ref); add(row.clip); });
  if (paths.size === 0) return;
  await tx.insert(studioObjectOwnersTable)
    .values([...paths].map(objectPath => ({ objectPath, ownerUserId: userId })))
    .onConflictDoNothing();
}

// ---- The active project ----------------------------------------------------

export async function listProjectsFor(userId: string): Promise<StudioProject[]> {
  await claimLegacyProjects(userId);
  return db.select().from(studioProjectsTable)
    .where(eq(studioProjectsTable.ownerUserId, userId))
    .orderBy(desc(studioProjectsTable.createdAt), desc(studioProjectsTable.id));
}

/**
 * The project this creator is working in. A first-time creator gets their own
 * copy of the starter season. Never returns another creator's project.
 */
export async function activeProjectFor(user: User): Promise<StudioProject> {
  await claimLegacyProjects(user.id);
  if (user.activeProjectId) {
    const [project] = await db.select().from(studioProjectsTable).where(and(
      eq(studioProjectsTable.id, user.activeProjectId),
      eq(studioProjectsTable.ownerUserId, user.id),
    ));
    if (project) return project;
  }
  return db.transaction(async tx => {
    await lockCreator(tx, user.id);
    let [project] = await tx.select().from(studioProjectsTable)
      .where(eq(studioProjectsTable.ownerUserId, user.id))
      .orderBy(desc(studioProjectsTable.createdAt), desc(studioProjectsTable.id))
      .limit(1);
    project ??= await insertStarterProject(tx, user.id);
    await tx.update(usersTable).set({ activeProjectId: project.id }).where(eq(usersTable.id, user.id));
    user.activeProjectId = project.id;
    return project;
  });
}

/** Indirection so request handlers' unit tests can supply a project without a database. */
export const projectResolver = {
  activeProjectFor: (user: User) => activeProjectFor(user),
};

export async function createProjectFor(
  user: User,
  details: ProjectDetails & { title: string },
  template: "starter" | "blank",
): Promise<StudioProject> {
  await claimLegacyProjects(user.id);
  return db.transaction(async tx => {
    await lockCreator(tx, user.id);
    const [{ total }] = await tx.select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(studioProjectsTable).where(eq(studioProjectsTable.ownerUserId, user.id));
    if (total >= MAX_PROJECTS_PER_USER) throw new ProjectLimitError();
    const project = template === "starter"
      ? await insertStarterProject(tx, user.id, details)
      : await insertBlankProject(tx, user.id, details);
    await tx.update(usersTable).set({ activeProjectId: project.id }).where(eq(usersTable.id, user.id));
    user.activeProjectId = project.id;
    return project;
  });
}

export async function activateProjectFor(user: User, projectId: number): Promise<StudioProject | null> {
  const [project] = await db.select().from(studioProjectsTable).where(and(
    eq(studioProjectsTable.id, projectId),
    eq(studioProjectsTable.ownerUserId, user.id),
  ));
  if (!project) return null;
  await db.update(usersTable).set({ activeProjectId: project.id }).where(eq(usersTable.id, user.id));
  user.activeProjectId = project.id;
  return project;
}

// ---- Ownership checks inside the active project ---------------------------

export async function ownedEpisode(projectId: number, episodeId: number) {
  const [episode] = await db.select().from(studioEpisodesTable).where(and(
    eq(studioEpisodesTable.id, episodeId),
    eq(studioEpisodesTable.projectId, projectId),
  ));
  return episode ?? null;
}

export async function ownedScene(projectId: number, sceneId: number) {
  const [row] = await db.select({ scene: studioScenesTable }).from(studioScenesTable)
    .innerJoin(studioEpisodesTable, eq(studioScenesTable.episodeId, studioEpisodesTable.id))
    .where(and(eq(studioScenesTable.id, sceneId), eq(studioEpisodesTable.projectId, projectId)));
  return row?.scene ?? null;
}

export async function ownedShot(projectId: number, shotId: number) {
  const [row] = await db.select({ shot: studioShotsTable }).from(studioShotsTable)
    .innerJoin(studioScenesTable, eq(studioShotsTable.sceneId, studioScenesTable.id))
    .innerJoin(studioEpisodesTable, eq(studioScenesTable.episodeId, studioEpisodesTable.id))
    .where(and(eq(studioShotsTable.id, shotId), eq(studioEpisodesTable.projectId, projectId)));
  return row?.shot ?? null;
}

export async function ownedCharacter(projectId: number, characterId: number) {
  const [character] = await db.select().from(studioCharactersTable).where(and(
    eq(studioCharactersTable.id, characterId),
    eq(studioCharactersTable.projectId, projectId),
  ));
  return character ?? null;
}

// ---- Private file ownership ------------------------------------------------

/** "/api/storage/objects/x" and "/objects/x" both mean the stored object "/objects/x". */
export function normalizeObjectPath(value: string | null | undefined): string | null {
  if (!value) return null;
  const path = value.startsWith("/api/storage/objects/") ? value.slice("/api/storage".length) : value;
  if (!path.startsWith("/objects/") || path.includes("..")) return null;
  return path;
}

export async function recordObjectOwner(value: string | null | undefined, userId: string): Promise<void> {
  const objectPath = normalizeObjectPath(value);
  if (!objectPath) return;
  await db.insert(studioObjectOwnersTable).values({ objectPath, ownerUserId: userId }).onConflictDoNothing();
}

export async function userOwnsObject(value: string | null | undefined, userId: string): Promise<boolean> {
  const objectPath = normalizeObjectPath(value);
  if (!objectPath) return false;
  const [row] = await db.select({ owner: studioObjectOwnersTable.ownerUserId }).from(studioObjectOwnersTable)
    .where(eq(studioObjectOwnersTable.objectPath, objectPath));
  return row?.owner === userId;
}

/** Projects the creator owns, for jobs (movie renderer) that run outside a request. */
export async function projectOwner(projectId: number): Promise<string | null> {
  const [project] = await db.select({ owner: studioProjectsTable.ownerUserId }).from(studioProjectsTable)
    .where(eq(studioProjectsTable.id, projectId));
  return project?.owner ?? null;
}
