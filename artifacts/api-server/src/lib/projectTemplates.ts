import {
  studioCharactersTable,
  studioEpisodesTable,
  studioProjectsTable,
  studioScenesTable,
  studioShotsTable,
  type StudioProject,
} from "@workspace/db";
import { eq } from "drizzle-orm";
import type { StudioTx } from "./projectAccess";

export type ProjectDetails = {
  title?: string;
  logline?: string;
  audience?: string;
  seasonLabel?: string;
};

/** A blank project: one empty episode, ready for the creator's own story. */
export async function insertBlankProject(tx: StudioTx, ownerUserId: string, details: ProjectDetails): Promise<StudioProject> {
  const [project] = await tx.insert(studioProjectsTable).values({
    ownerUserId,
    title: details.title ?? "Untitled series",
    logline: details.logline ?? "",
    audience: details.audience ?? "Ages 5–17 · family",
    seasonLabel: details.seasonLabel ?? "Season 01",
    activeEpisodeId: 0,
  }).returning();
  const [episode] = await tx.insert(studioEpisodesTable).values({
    projectId: project!.id,
    number: 1,
    title: "Episode 1",
    summary: "",
    status: "scripting",
    progress: 0,
    duration: "11:00",
  }).returning();
  const [updated] = await tx.update(studioProjectsTable)
    .set({ activeEpisodeId: episode!.id })
    .where(eq(studioProjectsTable.id, project!.id))
    .returning();
  return updated!;
}

/**
 * The sample season ("The Lightbearer") every new creator starts with, so the
 * studio is never empty on first visit. Creators can rename or replace it.
 */
export async function insertStarterProject(tx: StudioTx, ownerUserId: string, overrides: ProjectDetails = {}): Promise<StudioProject> {
  const [project] = await tx
    .insert(studioProjectsTable)
    .values({
      ownerUserId,
      title: overrides.title ?? "The Lightbearer",
      logline: overrides.logline ??
        "When a quiet student discovers courage is stronger than fear, an ordinary school becomes the front line for a new kind of battle.",
      audience: overrides.audience ?? "Ages 5–17 · family adventure",
      seasonLabel: overrides.seasonLabel ?? "Season 01 · The First Light",
      activeEpisodeId: 1,
    })
    .returning();

  const episodes = await tx
    .insert(studioEpisodesTable)
    .values([
      {
        projectId: project.id,
        number: 1,
        title: "The First Light",
        summary: "A hidden call. A brave yes.",
        status: "storyboarding",
        progress: 68,
        duration: "11:30",
      },
      {
        projectId: project.id,
        number: 2,
        title: "The Narrow Way",
        summary: "The shortcut asks too much.",
        status: "scripting",
        progress: 32,
        duration: "12:00",
      },
      {
        projectId: project.id,
        number: 3,
        title: "Not Alone",
        summary: "Courage becomes a chorus.",
        status: "scripting",
        progress: 18,
        duration: "11:45",
      },
    ])
    .returning();

  await tx
    .update(studioProjectsTable)
    .set({ activeEpisodeId: episodes[0].id })
    .where(eq(studioProjectsTable.id, project.id));

  const scenes = await tx
    .insert(studioScenesTable)
    .values([
      {
        episodeId: episodes[0].id,
        number: 1,
        heading: "INT. SCHOOL HALLWAY — LATE AFTERNOON",
        synopsis:
          "Mara chooses to stop running when the frightened first-year student drops his books.",
        content:
          "MARA\n(quietly)\nYou do not have to carry all of that by yourself.\n\nA locker door shudders at the far end of the hall. The lights flicker. Mara looks up, then steps between the sound and the younger student.",
        status: "review",
        duration: "01:35",
      },
      {
        episodeId: episodes[0].id,
        number: 2,
        heading: "EXT. OLD CHAPEL STEPS — BLUE HOUR",
        synopsis:
          "The team learns the light responds to trust, not volume.",
        content:
          "JONAH\nThe light is not a weapon.\n\nMARA\nThen why does it feel like one?\n\nJonah opens his hand. The glow steadies when they stand together.",
        status: "draft",
        duration: "02:10",
      },
    ])
    .returning();

  await tx.insert(studioCharactersTable).values([
    {
      projectId: project.id,
      name: "Mara",
      role: "Reluctant lightbearer",
      personality: "Observant, funny when nervous, fiercely protective.",
      arc: "From hiding her gifts to trusting the people who stand with her.",
      faithLesson: "Courage grows when we choose truth over fear.",
      visualNotes: "Copper curls, navy school jacket, warm gold light at the hands.",
      referenceImageUrl: null,
    },
    {
      projectId: project.id,
      name: "Jonah",
      role: "Steady friend",
      personality: "Patient, inventive, and quietly brave.",
      arc: "From fixing everything alone to learning to receive help.",
      faithLesson: "Wisdom can be gentle and still move first.",
      visualNotes: "Round glasses, teal hoodie, sketchbook with star maps.",
      referenceImageUrl: null,
    },
    {
      projectId: project.id,
      name: "The Hush",
      role: "Shadow force",
      personality: "Imposing without cruelty; feeds on isolation.",
      arc: "A pressure the team learns to name instead of fear.",
      faithLesson: "What is hidden loses power when brought into the light.",
      visualNotes: "Soft-edged ink silhouette, violet rim light, no graphic violence.",
      referenceImageUrl: null,
    },
  ]);

  await tx.insert(studioShotsTable).values([
    {
      sceneId: scenes[0].id,
      number: 1,
      description: "Mara notices the dropped books before the hallway does.",
      shotType: "Medium close-up",
      movement: "Slow push-in",
      angle: "Eye level",
      beat: "Attention becomes compassion.",
      duration: "00:04",
      referenceImageUrl: null,
      status: "planned",
    },
    {
      sceneId: scenes[0].id,
      number: 2,
      description: "A locker shudders in the distance as Mara steps forward.",
      shotType: "Wide",
      movement: "Dolly back",
      angle: "Low angle",
      beat: "A small choice feels enormous.",
      duration: "00:05",
      referenceImageUrl: null,
      status: "planned",
    },
    {
      sceneId: scenes[0].id,
      number: 3,
      description: "Warm light gathers around Mara's hand, soft not sharp.",
      shotType: "Insert",
      movement: "Orbit",
      angle: "Three-quarter",
      beat: "Power answers to purpose.",
      duration: "00:04",
      referenceImageUrl: null,
      status: "queued",
    },
  ]);
  const [current] = await tx.select().from(studioProjectsTable).where(eq(studioProjectsTable.id, project!.id));
  return current!;
}
