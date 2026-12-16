import { ObjectStorageService } from "../objectStorage";
import { VideoGenerationProviderError, type VideoReferenceImage } from "../video-provider";

/** Accepts `/objects/...` or `/api/storage/objects/...`; returns the `/objects/...` form, or null. */
export function referenceObjectPath(objectUrl: string): string | null {
  if (objectUrl.startsWith("/objects/")) return objectUrl;
  if (objectUrl.startsWith("/api/storage/objects/")) return objectUrl.slice("/api/storage".length);
  return null;
}

export async function loadReferenceImage(objectUrl: string): Promise<VideoReferenceImage> {
  const objectPath = referenceObjectPath(objectUrl);
  if (!objectPath) {
    throw new VideoGenerationProviderError("The selected reference is not a saved studio image.", 400);
  }
  const file = await new ObjectStorageService().getObjectEntityFile(objectPath);
  const [metadata] = await file.getMetadata();
  const mimeType = metadata.contentType?.toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType ?? "")) {
    throw new VideoGenerationProviderError("Use a saved JPEG, PNG, or WebP image as the reference.", 400);
  }
  if (Number(metadata.size ?? 0) > 10 * 1024 * 1024) {
    throw new VideoGenerationProviderError("The selected reference image must be 10 MB or smaller.", 400);
  }
  const [bytes] = await file.download();
  return {
    mimeType: mimeType as VideoReferenceImage["mimeType"],
    data: bytes.toString("base64"),
  };
}
