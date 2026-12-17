// Run in the Replit Shell, once, to copy the studio's private and public files
// to your own Google Cloud Storage bucket. Safe to re-run: files already in the
// destination are skipped, and nothing is deleted from Replit.
//
//   DEST_GCS_SERVICE_ACCOUNT_JSON="$(cat key.json)" \
//   DEST_PRIVATE_OBJECT_DIR=/your-bucket/private \
//   DEST_PUBLIC_OBJECT_DIR=/your-bucket/public \
//   pnpm --filter @workspace/api-server exec tsx scripts/copy-storage.ts
import { Storage } from "@google-cloud/storage";
import { pipeline } from "node:stream/promises";
import { objectStorageClient } from "../src/lib/objectStorage";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} first.`);
  return value;
}

function parse(path: string) {
  const [bucket, ...prefix] = path.replace(/^\/|\/$/g, "").split("/");
  return { bucket: bucket!, prefix: prefix.length ? `${prefix.join("/")}/` : "" };
}

if (process.env.GCS_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error("Run this on Replit without GCS credentials set, so it can read from App Storage.");
}
const credentials = JSON.parse(required("DEST_GCS_SERVICE_ACCOUNT_JSON"));
const destination = new Storage({ credentials, projectId: credentials.project_id });

const pairs = [{ from: required("PRIVATE_OBJECT_DIR"), to: required("DEST_PRIVATE_OBJECT_DIR") }];
const publicPaths = (process.env.PUBLIC_OBJECT_SEARCH_PATHS ?? "").split(",").map(path => path.trim()).filter(Boolean);
for (const from of publicPaths) pairs.push({ from, to: required("DEST_PUBLIC_OBJECT_DIR") });

let copied = 0;
let skipped = 0;
let failed = 0;
for (const pair of pairs) {
  const from = parse(pair.from);
  const to = parse(pair.to);
  const [files] = await objectStorageClient.bucket(from.bucket).getFiles({ prefix: from.prefix });
  for (const file of files) {
    const name = `${to.prefix}${file.name.slice(from.prefix.length)}`;
    try {
      const target = destination.bucket(to.bucket).file(name);
      const [exists] = await target.exists();
      if (exists) { skipped += 1; continue; }
      const [metadata] = await file.getMetadata();
      await pipeline(file.createReadStream(), target.createWriteStream({
        resumable: false,
        metadata: {
          contentType: metadata.contentType,
          cacheControl: metadata.cacheControl,
          metadata: metadata.metadata, // Keeps each file's access policy.
        },
      }));
      copied += 1;
    } catch (error) {
      failed += 1;
      console.error(`Could not copy ${file.name}:`, error instanceof Error ? error.message : error);
    }
  }
}
console.log(`Copied ${copied}, skipped ${skipped} already there, failed ${failed}.`);
if (failed) process.exitCode = 1;
