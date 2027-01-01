import { pipeline } from 'node:stream/promises';
import express, { Router, type ErrorRequestHandler, type RequestHandler } from 'express';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import { itemParams } from '../../validation.js';
import { photoQuery } from './schema.js';
import { getPhoto, putPhoto } from './service.js';

const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Checks the headers before the body is read. */
const checkType: RequestHandler = (req, _res, next) => {
  if (!TYPES.includes(req.get('content-type') ?? '') || req.get('content-encoding')) {
    throw new AppError('UNSUPPORTED_PHOTO', 'Only JPEG, PNG and WebP photos are accepted');
  }
  next();
};

const tooLarge: ErrorRequestHandler = (err: unknown, _req, _res, next) => {
  const isTooLarge = err instanceof Error && 'type' in err && err.type === 'entity.too.large';
  next(isTooLarge ? new AppError('PHOTO_TOO_LARGE', 'A photo can have at most 4 MB') : err);
};

export function photoRoutes(deps: AppDeps): Router {
  const router = Router();
  const readBody = express.raw({ type: TYPES, limit: MAX_BYTES });

  router.put('/:id', checkType, readBody, async (req, res) => {
    const { id } = itemParams.parse(req.params);
    const { kind } = photoQuery.parse(req.query);
    // Without a body the parser leaves something else than a Buffer.
    const body: unknown = req.body;
    const bytes = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
    const contentType = req.get('content-type')!;
    const { created, data } = await putPhoto(deps, res.locals.auth, {
      id,
      kind,
      contentType,
      bytes,
    });
    res.status(created ? 201 : 200).json(data);
  });

  router.get('/:id', async (req, res) => {
    const photo = await getPhoto(deps, res.locals.auth, itemParams.parse(req.params).id);
    res.setHeader('Content-Type', photo.contentType);
    res.setHeader('Content-Length', photo.bytes);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    await pipeline(photo.file, res);
  });
  router.use(tooLarge);
  return router;
}
