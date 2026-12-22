/**
 * LOCAL OBJECT STORAGE — a small disk-backed stand-in for the Google Cloud Storage
 * client that Replit App Storage provides.
 *
 * Used ONLY when LOCAL_OBJECT_STORAGE_DIR is set and the app is not on Replit
 * (no REPL_ID). It implements just the File/Bucket methods this app calls, so
 * reference uploads, private media, episode MP4s and storyboard movies work on a PC.
 * Files live at <dir>/<bucket>/<object>, with metadata in a sibling ".meta.json".
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve, sep } from "node:path";

export const LOCAL_BUCKET = "local-bucket";

export function localObjectStorageRoot(): string | null {
  const dir = process.env.LOCAL_OBJECT_STORAGE_DIR?.trim();
  if (!dir || process.env.REPL_ID) return null;
  return isAbsolute(dir) ? dir : resolve(process.cwd(), dir);
}

type StoredMetadata = { contentType?: string; cacheControl?: string; metadata?: Record<string, string> };

function safePath(root: string, ...parts: string[]): string {
  const target = resolve(root, ...parts);
  const base = resolve(root);
  if (target !== base && !target.startsWith(base + sep)) throw new Error("Invalid object path");
  return target;
}

class LocalFile {
  readonly dataPath: string;
  private readonly metaPath: string;

  constructor(root: string, readonly bucketName: string, readonly name: string) {
    if (name.split("/").some(part => part === ".." || part === "")) throw new Error("Invalid object name");
    this.dataPath = safePath(root, bucketName, ...name.split("/"));
    this.metaPath = `${this.dataPath}.meta.json`;
  }

  private readMeta(): Promise<StoredMetadata> {
    return readFile(this.metaPath, "utf8").then(text => JSON.parse(text) as StoredMetadata, () => ({}));
  }

  private writeMetaSync(meta: StoredMetadata) {
    mkdirSync(dirname(this.dataPath), { recursive: true });
    writeFileSync(this.metaPath, JSON.stringify(meta));
  }

  async exists(): Promise<[boolean]> {
    return [existsSync(this.dataPath)];
  }

  async getMetadata(): Promise<[Record<string, unknown> & StoredMetadata & { size: number }]> {
    let info;
    try { info = await stat(this.dataPath); }
    catch { throw Object.assign(new Error(`No such object: ${this.bucketName}/${this.name}`), { code: 404 }); }
    const meta = await this.readMeta();
    return [{ ...meta, name: this.name, bucket: this.bucketName, size: info.size, updated: info.mtime.toISOString() }];
  }

  async setMetadata(update: StoredMetadata): Promise<void> {
    const meta = await this.readMeta();
    this.writeMetaSync({ ...meta, ...update, metadata: { ...meta.metadata, ...update.metadata } });
  }

  createReadStream(options?: { start?: number; end?: number }) {
    return createReadStream(this.dataPath, options);
  }

  createWriteStream(options?: { metadata?: StoredMetadata }) {
    this.writeMetaSync({ contentType: options?.metadata?.contentType, cacheControl: options?.metadata?.cacheControl });
    return createWriteStream(this.dataPath);
  }

  async save(data: Buffer, options?: { contentType?: string }): Promise<void> {
    this.writeMetaSync({ contentType: options?.contentType });
    await writeFile(this.dataPath, data);
  }

  async download(): Promise<[Buffer]> {
    return [await readFile(this.dataPath)];
  }

  async delete(options?: { ignoreNotFound?: boolean }): Promise<void> {
    if (!existsSync(this.dataPath) && !options?.ignoreNotFound) {
      throw Object.assign(new Error(`No such object: ${this.bucketName}/${this.name}`), { code: 404 });
    }
    await rm(this.dataPath, { force: true });
    await rm(this.metaPath, { force: true });
  }
}

class LocalBucket {
  constructor(private readonly root: string, readonly name: string) {}

  file(objectName: string) {
    return new LocalFile(this.root, this.name, objectName);
  }

  async upload(localPath: string, options: { destination: string; metadata?: StoredMetadata }) {
    const file = this.file(options.destination);
    await mkdir(dirname(file.dataPath), { recursive: true });
    await copyFile(localPath, file.dataPath);
    await file.setMetadata({ contentType: options.metadata?.contentType, cacheControl: options.metadata?.cacheControl });
    return [file];
  }
}

export class LocalStorage {
  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true });
  }

  bucket(name: string) {
    return new LocalBucket(this.root, name);
  }
}

// ---- Signed local upload URLs (stand-in for App Storage presigned PUT URLs) ----

const signingKey = randomBytes(32);
export const LOCAL_UPLOAD_ROUTE = "/api/storage/local-uploads/";

function signature(entity: string, expires: number) {
  return createHmac("sha256", signingKey).update(`${entity}\n${expires}`).digest("hex");
}

export function signLocalUploadUrl(baseUrl: string, entity: string, ttlSec: number): string {
  const expires = Date.now() + ttlSec * 1000;
  const url = new URL(`${LOCAL_UPLOAD_ROUTE}${entity}`, baseUrl);
  url.searchParams.set("expires", String(expires));
  url.searchParams.set("sig", signature(entity, expires));
  return url.toString();
}

export function verifyLocalUploadUrl(entity: string, expires: unknown, sig: unknown): boolean {
  const expiresAt = Number(expires);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() || typeof sig !== "string") return false;
  const expected = Buffer.from(signature(entity, expiresAt), "hex");
  const given = Buffer.from(sig, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function localFileSize(path: string): number {
  return statSync(path).size;
}
