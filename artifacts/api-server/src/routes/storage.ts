import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import {
  RequestUploadUrlBody,
  RequestUploadUrlResponse,
} from '@workspace/api-zod';
import { Router, type IRouter, type Request, type Response } from 'express';

import { ObjectPermission } from '../lib/objectAcl';
import { streamPrivateMedia } from '../lib/privateMedia';
import {
  ObjectNotFoundError,
  ObjectStorageService,
  objectStorageClient,
  usingLocalObjectStorage,
} from '../lib/objectStorage';
import { verifyLocalUploadUrl } from '../lib/localObjectStorage';
import { recordObjectOwner, userOwnsObject } from '../lib/projectAccess';

const MAX_REFERENCE_BYTES = 10 * 1024 * 1024;

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

function hasAuthenticatedSession(req: Request): boolean { return !!req.dbUser; }

/**
 * POST /storage/uploads/request-url
 *
 * Request a presigned URL for file upload.
 * The client sends JSON metadata (name, size, contentType) — NOT the file.
 * Then uploads the file directly to the returned presigned URL.
 * Requires auth middleware so public callers cannot mint write-capable URLs.
 */
router.post(
  '/storage/uploads/request-url',
  async (req: Request, res: Response) => {
    if (!hasAuthenticatedSession(req)) {
      res.status(401).json({ error: 'Unauthorized' });

      return;
    }

    const parsed = RequestUploadUrlBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Missing or invalid required fields' });
      return;
    }
    if (
      parsed.data.size > 10 * 1024 * 1024 ||
      !parsed.data.contentType.startsWith('image/')
    ) {
      res.status(400).json({ error: 'Reference images must be 10 MB or smaller' });
      return;
    }

    try {
      const { name, size, contentType } = parsed.data;

      // Local uploads go back through the page's own origin (the dev proxy).
      const baseUrl = req.get('origin') || `${req.protocol}://${req.get('host')}`;
      const uploadURL = await objectStorageService.getObjectEntityUploadURL(baseUrl);
      const objectPath =
        objectStorageService.normalizeObjectEntityPath(uploadURL);
      // The file belongs to the creator who asked for the upload link.
      await recordObjectOwner(objectPath, req.dbUser!.id);

      res.json(
        RequestUploadUrlResponse.parse({
          uploadURL,
          objectPath,
          metadata: { name, size, contentType },
        }),
      );
    } catch (error) {
      req.log.error({ err: error }, 'Error generating upload URL');
      res.status(500).json({ error: 'Failed to generate upload URL' });
    }
  },
);

/**
 * PUT /storage/local-uploads/uploads/:id  (PC only)
 *
 * Stand-in for App Storage presigned upload URLs when files are kept on local
 * disk. The short-lived HMAC signature in the URL is the only credential,
 * exactly like a presigned URL, so this route sits outside the studio gate.
 */
router.put('/storage/local-uploads/uploads/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const entity = `uploads/${id}`;
  if (!usingLocalObjectStorage || !/^[0-9a-f-]{36}$/.test(id)
    || !verifyLocalUploadUrl(entity, req.query.expires, req.query.sig)) {
    res.status(403).json({ error: 'Upload link is invalid or has expired' });
    return;
  }
  const contentType = req.get('content-type') || '';
  const declared = Number(req.get('content-length') || 0);
  if (!contentType.startsWith('image/') || declared > MAX_REFERENCE_BYTES) {
    res.status(400).json({ error: 'Reference images must be 10 MB or smaller' });
    return;
  }
  const directory = objectStorageService.getPrivateObjectDir().replace(/^\/|\/$/g, '');
  const [bucket, ...prefix] = directory.split('/');
  const file = objectStorageClient.bucket(bucket!).file([...prefix, entity].join('/'));
  let received = 0;
  req.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > MAX_REFERENCE_BYTES) req.destroy(new Error('Upload too large'));
  });
  try {
    await pipeline(req, file.createWriteStream({ metadata: { contentType, cacheControl: 'private, no-store' } }));
    res.status(200).end();
  } catch (error) {
    await file.delete({ ignoreNotFound: true }).catch(() => undefined);
    req.log.warn({ err: error }, 'Local upload failed');
    if (!res.headersSent) res.status(400).json({ error: 'Upload failed' });
  }
});

/**
 * GET /storage/public-objects/*
 *
 * Serve public assets from PUBLIC_OBJECT_SEARCH_PATHS.
 * These are unconditionally public — no authentication or ACL checks.
 * IMPORTANT: Always provide this endpoint when object storage is set up.
 */
router.get(
  '/storage/public-objects/*filePath',
  async (req: Request, res: Response) => {
    try {
      const raw = req.params.filePath;
      const filePath = Array.isArray(raw) ? raw.join('/') : raw;
      const file = await objectStorageService.searchPublicObject(filePath);
      if (!file) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      const response = await objectStorageService.downloadObject(file);

      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));

      if (response.body) {
        const nodeStream = Readable.fromWeb(
          response.body as ReadableStream<Uint8Array>,
        );
        nodeStream.pipe(res);
      } else {
        res.end();
      }
    } catch (error) {
      req.log.error({ err: error }, 'Error serving public object');
      res.status(500).json({ error: 'Failed to serve public object' });
    }
  },
);

/**
 * GET /storage/objects/*
 *
 * Serve object entities from PRIVATE_OBJECT_DIR.
 * These are served from a separate path from /public-objects and can optionally
 * be protected with authentication or ACL checks based on the use case.
 */
router.get('/storage/objects/*path', async (req: Request, res: Response) => {
  try {
    if (!hasAuthenticatedSession(req)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join('/') : raw;
    const objectPath = `/objects/${wildcardPath}`;
    // Only the creator who owns a file may read it (404, not 403: no hints).
    if (!await userOwnsObject(objectPath, req.dbUser!.id)) {
      res.status(404).json({ error: 'Object not found' });
      return;
    }
    const objectFile =
      await objectStorageService.getObjectEntityFile(objectPath);

    await streamPrivateMedia(objectFile, req, res);
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, 'Object not found');
      res.status(404).json({ error: 'Object not found' });
      return;
    }
    req.log.error({ err: error }, 'Error serving object');
    res.status(500).json({ error: 'Failed to serve object' });
  }
});

export default router;
