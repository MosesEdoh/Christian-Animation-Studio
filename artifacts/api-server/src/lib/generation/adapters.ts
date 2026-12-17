import {
  generateGoogleOmniVideoBytes,
  VideoGenerationProviderError,
  type VideoReferenceImage,
} from "../video-provider";
import type { GenerationParams, ModelDefinition, ProviderId } from "./models";

export type GenerationOutputBytes = {
  bytes: Buffer;
  contentType: string;
  extension: string;
};

export type AdapterRequest = {
  model: ModelDefinition;
  params: GenerationParams;
  referenceImages: VideoReferenceImage[];
  signal: AbortSignal;
};

/**
 * Translates the studio's standard request into one provider's API. Adapters
 * return media bytes; the worker stores them, so provider links never reach users.
 */
export interface ProviderAdapter {
  id: ProviderId;
  /** Minimum gap between calls from one server process, to protect provider quota. */
  minIntervalMs: number;
  generate(request: AdapterRequest): Promise<GenerationOutputBytes[]>;
}

export class GenerationProviderError extends Error {
  constructor(message: string, public readonly retryable: boolean, public readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "GenerationProviderError";
  }
}

/** Quota limits and provider outages are worth retrying; bad requests and missing setup are not. */
export function toGenerationProviderError(error: unknown): GenerationProviderError {
  if (error instanceof GenerationProviderError) return error;
  if (error instanceof VideoGenerationProviderError) {
    const retryable = error.statusCode === 429 || error.statusCode === 502 || error.statusCode === 504;
    return new GenerationProviderError(error.message, retryable, error.retryAfterSeconds);
  }
  return new GenerationProviderError("The provider could not complete this request.", true);
}

function configuredInterval(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.min(value, 120_000) : fallback;
}

export const googleOmniAdapter: ProviderAdapter = {
  id: "google-omni",
  minIntervalMs: configuredInterval("GEMINI_VIDEO_MIN_INTERVAL_MS", 15_000),
  async generate({ model, params, referenceImages, signal }) {
    const bytes = await generateGoogleOmniVideoBytes({
      prompt: params.prompt,
      referenceImage: referenceImages[0],
      aspectRatio: params.aspectRatio,
      resolution: params.resolution,
      durationSeconds: params.durationSeconds,
      signal,
    }, { model: model.providerModel });
    return [{ bytes, contentType: "video/mp4", extension: "mp4" }];
  },
};

export const ADAPTERS: Readonly<Record<ProviderId, ProviderAdapter>> = {
  "google-omni": googleOmniAdapter,
};
