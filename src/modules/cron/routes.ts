import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import { cleanup } from './service.js';

const sha256 = (text: string) => createHash('sha256').update(text).digest();

export function cronRoutes(deps: AppDeps): Router {
  const router = Router();
  const expected = sha256(`Bearer ${deps.config.cronSecret}`);
  router.get('/cleanup', async (req, res) => {
    if (!timingSafeEqual(sha256(req.get('authorization') ?? ''), expected)) {
      throw new AppError('UNAUTHENTICATED', 'Not allowed');
    }
    res.json(await cleanup(deps));
  });
  return router;
}
