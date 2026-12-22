// The model registry: the one place that says which models exist, which
// provider runs each one, what it costs and which inputs it accepts. Adding a
// model is a new entry here plus, for a new provider, an adapter.

export type ProviderId = "google-omni";
export type GenerationKind = "image" | "video";
export type AspectRatio = "16:9" | "9:16";
export type Resolution = "720p" | "1080p";

export type ModelDefinition = {
  id: string;
  label: string;
  kind: GenerationKind;
  provider: ProviderId;
  /** Provider-side model name; when absent the adapter uses its own default. */
  providerModel?: string;
  /** Credits charged per job. Recorded on the job now; enforced once billing exists. */
  costCredits: number;
  aspectRatios: readonly AspectRatio[];
  resolutions: readonly Resolution[];
  /** Video only: inclusive bounds in whole seconds. */
  durationSeconds?: { min: number; max: number; default: number };
  /** Most reference images a request may carry; 0 means none. */
  maxReferenceImages: number;
  maxPromptLength: number;
};

export const MODELS: readonly ModelDefinition[] = [
  {
    id: "google-omni-video",
    label: "Google Gemini Omni (video)",
    kind: "video",
    provider: "google-omni",
    costCredits: 10,
    aspectRatios: ["16:9", "9:16"],
    resolutions: ["720p", "1080p"],
    durationSeconds: { min: 3, max: 15, default: 5 },
    maxReferenceImages: 1,
    maxPromptLength: 3_000,
  },
];

export function findModel(id: string): ModelDefinition | undefined {
  return MODELS.find(model => model.id === id);
}

export type GenerationParams = {
  prompt: string;
  aspectRatio: AspectRatio;
  resolution: Resolution;
  durationSeconds?: number;
  referenceImageUrls: string[];
};

export type GenerationParamsInput = {
  prompt: string;
  aspectRatio?: string | null;
  resolution?: string | null;
  durationSeconds?: number | null;
  referenceImageUrls?: string[] | null;
};

/** Check a request against the model's limits and fill in its defaults. */
export function normalizeGenerationParams(
  model: ModelDefinition,
  input: GenerationParamsInput,
): { ok: true; params: GenerationParams } | { ok: false; error: string } {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > model.maxPromptLength) {
    return { ok: false, error: `Enter a prompt between 1 and ${model.maxPromptLength.toLocaleString("en-US")} characters.` };
  }
  const aspectRatio = (input.aspectRatio ?? model.aspectRatios[0]) as AspectRatio;
  if (!model.aspectRatios.includes(aspectRatio)) {
    return { ok: false, error: `${model.label} supports ${model.aspectRatios.join(" or ")} only.` };
  }
  const resolution = (input.resolution ?? model.resolutions[0]) as Resolution;
  if (!model.resolutions.includes(resolution)) {
    return { ok: false, error: `${model.label} supports ${model.resolutions.join(" or ")} only.` };
  }
  let durationSeconds: number | undefined;
  if (model.kind === "video") {
    const bounds = model.durationSeconds!;
    durationSeconds = input.durationSeconds ?? bounds.default;
    if (!Number.isInteger(durationSeconds) || durationSeconds < bounds.min || durationSeconds > bounds.max) {
      return { ok: false, error: `Choose a duration from ${bounds.min} to ${bounds.max} seconds.` };
    }
  } else if (input.durationSeconds != null) {
    return { ok: false, error: "Image models do not take a duration." };
  }
  const referenceImageUrls = [...new Set(input.referenceImageUrls ?? [])];
  if (referenceImageUrls.length > model.maxReferenceImages) {
    return {
      ok: false,
      error: model.maxReferenceImages === 0
        ? `${model.label} does not accept reference images.`
        : `${model.label} accepts at most ${model.maxReferenceImages} reference image(s).`,
    };
  }
  return { ok: true, params: { prompt, aspectRatio, resolution, durationSeconds, referenceImageUrls } };
}
